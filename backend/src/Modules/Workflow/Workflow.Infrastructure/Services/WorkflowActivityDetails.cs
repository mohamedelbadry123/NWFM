using Microsoft.EntityFrameworkCore;
using NWFM.Shared.Abstractions;
using NWFM.Shared.Integration.Organization;
using NWFM.Shared.Organization;
using NWFM.Shared.Results;
using Workflow.Application.Abstractions;
using Workflow.Application.Helpers;
using Workflow.Application.Integrations;
using Workflow.Application.Workspace;
using Workflow.Domain.Entities;
using Workflow.Domain.Enums;
using Workflow.Domain.Repositories;
using Workflow.Infrastructure.Persistence;

namespace Workflow.Infrastructure.Services;

/// <summary>
/// The field activity reads behind <c>GET api/workflow/activities/{id}</c> and <c>.../current-task-type</c>. A Task
/// Type visit owns exactly the sub-workflows started for it (and what they call), so steps are never attributed across
/// visits; the root's own steps belong to no Task Type. What is current comes from the executions' state.
/// </summary>
internal sealed class WorkflowActivityDetails(WorkflowDbContext db, ICurrentTenant tenant, IOrgScopeProvider scopes, IOrgDirectory directory,
    IWorkflowVersionRepository versions, IWorkItemDtoAssembler assembler, IWorkflowGroupDirectory groups, IWorkItemMoreInfo moreInfo,
    IWorkflowRoleAssignments? roleAssignments = null) : IWorkflowActivityDetails
{
    /// <summary>The engine's own nesting limit; deeper trees are rejected at publication.</summary>
    private const int MaxDepth = 16;

    private static readonly WorkflowInstanceStatus[] EditableStatuses =
        [WorkflowInstanceStatus.Pending, WorkflowInstanceStatus.Running, WorkflowInstanceStatus.Suspended];

    internal static readonly Error NotFound = new("Workflow.Activity.NotFound", "Instance not found.");

    private const string FollowOnly = "Your account can follow this activity but cannot perform task actions.";

    private OrgScopeSet? _scope;
    private readonly Dictionary<Guid, WorkflowVersion> _versions = [];
    private readonly Dictionary<Guid, string> _executionNames = [];

    public async Task<Result<ActivityOverviewDto>> OverviewAsync(Guid instanceId, ActivityDetailAccess access, CancellationToken ct)
    {
        var root = await RootAsync(instanceId, ct);
        if (root is null) return Result.Failure<ActivityOverviewDto>(NotFound);
        var version = await VersionAsync(root.PinnedWorkflowVersionId, ct);
        var rows = await db.ActivityInstances.AsNoTracking().Where(a => a.WorkflowInstanceId == root.Id).ToListAsync(ct);
        var visits = Visits(root, version, rows);
        return Result.Success(new ActivityOverviewDto(await HeaderAsync(root, version, access, ct),
            ActivityCurrentStates.Of(visits.Count(v => v.IsCurrent)), visits, ActivityMapBuilder.Build(root, version, rows)));
    }

    public async Task<Result<ActivityCurrentTaskTypeDto>> CurrentTaskTypeAsync(Guid instanceId, Guid actor, ActivityDetailAccess access, CancellationToken ct)
    {
        var root = await RootAsync(instanceId, ct);
        if (root is null) return Result.Failure<ActivityCurrentTaskTypeDto>(NotFound);
        var version = await VersionAsync(root.PinnedWorkflowVersionId, ct);
        var rows = await db.ActivityInstances.AsNoTracking().Where(a => a.WorkflowInstanceId == root.Id).ToListAsync(ct);
        var current = Visits(root, version, rows).Where(v => v.IsCurrent).ToList();

        ActivityCurrentTaskTypeDetailDto? detail = null;
        if (current.Count == 1)
        {
            var visit = current[0];
            var execution = rows.Single(r => r.Id == visit.ExecutionId);
            var info = await moreInfo.ReadTaskTypeAsync(tenant.OrganizationId, root.Id, visit.ExecutionId, actor, ct);
            detail = new(visit, execution.DueAt, info.IsSuccess ? info.Value : null,
                await StepsAsync(root, await OwnedStepsAsync(root, execution, ct), actor, access, ct));
        }
        // The root's own steps exist only in designs without Task Types; they belong to the activity, not to a visit.
        var rootSteps = rows.Where(r => r.ActivityType == ActivityType.UserTask && r.Status == ActivityInstanceStatus.Active)
            .Select(r => (Instance: root, Execution: r)).ToList();
        return Result.Success(new ActivityCurrentTaskTypeDto(await HeaderAsync(root, version, access, ct),
            ActivityCurrentStates.Of(current.Count), detail, await StepsAsync(root, rootSteps, actor, access, ct)));
    }

    public async Task<Result<ActivityStepDto>> TaskAsync(Guid workItemId, Guid actor, ActivityDetailAccess access, CancellationToken ct)
    {
        var item = await db.WorkItems.AsNoTracking()
            .FirstOrDefaultAsync(w => w.Id == workItemId && w.OrganizationId == tenant.OrganizationId, ct);
        if (item is null) return Result.Failure<ActivityStepDto>(NotFound);
        var instance = await db.WorkflowInstances.AsNoTracking()
            .FirstOrDefaultAsync(i => i.Id == item.WorkflowInstanceId && i.OrganizationId == tenant.OrganizationId, ct);
        var execution = await db.ActivityInstances.AsNoTracking()
            .FirstOrDefaultAsync(a => a.Id == item.ActivityInstanceId && a.WorkflowInstanceId == item.WorkflowInstanceId, ct);
        // The task's own run must be in coverage (the grid's per-task read rule), not merely its root request.
        if (instance is null || execution is null || !WorkflowScopeFilter.Allows(instance, await ScopeAsync(ct)))
            return Result.Failure<ActivityStepDto>(NotFound);

        // The field activity must be in coverage too: walk up to the root request, within the engine's nesting limit.
        var top = instance;
        for (var depth = 0; top.ParentInstanceId is Guid parentId && depth < MaxDepth; depth++)
        {
            var parent = await db.WorkflowInstances.AsNoTracking()
                .FirstOrDefaultAsync(i => i.Id == parentId && i.OrganizationId == tenant.OrganizationId, ct);
            if (parent is null) return Result.Failure<ActivityStepDto>(NotFound);
            top = parent;
        }
        var root = top.ParentInstanceId is null ? await RootAsync(top.Id, ct) : null;
        if (root is null) return Result.Failure<ActivityStepDto>(NotFound);

        // Only the clicked task is described, so sibling tasks' forms are never assembled.
        return Result.Success((await StepsAsync(root, [(instance, execution)], actor, access, ct, workItemId)).Single());
    }

    private async Task<OrgScopeSet> ScopeAsync(CancellationToken ct) => _scope ??= await scopes.GetCurrentUserScopeAsync(ct);

    /// <summary>Only a root in this tenant and in the caller's coverage; anything else is indistinguishable from missing.</summary>
    private async Task<WorkflowInstance?> RootAsync(Guid instanceId, CancellationToken ct)
    {
        var root = await db.WorkflowInstances.AsNoTracking()
            .FirstOrDefaultAsync(i => i.Id == instanceId && i.OrganizationId == tenant.OrganizationId, ct);
        return root is { ParentInstanceId: null } && WorkflowScopeFilter.Allows(root, await ScopeAsync(ct)) ? root : null;
    }

    private async Task<WorkflowVersion> VersionAsync(Guid id, CancellationToken ct)
    {
        if (!_versions.TryGetValue(id, out var version))
            _versions[id] = version = await versions.GetByIdWithProjectionAsync(id, ct)
                ?? throw new InvalidOperationException("A running instance's pinned workflow version is missing.");
        return version;
    }

    /// <summary>The root's Task Type visits in start order; Pending executions have not been visited yet.</summary>
    private static List<ActivityTaskTypeVisitDto> Visits(WorkflowInstance root, WorkflowVersion version, IReadOnlyList<ActivityInstance> rows)
    {
        var inProgress = root.Status is WorkflowInstanceStatus.Running or WorkflowInstanceStatus.Suspended;
        var visitsOfNode = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        var result = new List<ActivityTaskTypeVisitDto>();
        foreach (var row in rows.Where(r => r.ActivityType == ActivityType.MainActivity && r.Status != ActivityInstanceStatus.Pending)
                     .OrderBy(r => r.StartedAt).ThenBy(r => r.Id))
        {
            var visit = visitsOfNode[row.ActivityNodeKey] = visitsOfNode.GetValueOrDefault(row.ActivityNodeKey) + 1;
            var node = version.Activities.FirstOrDefault(a => a.NodeKey == row.ActivityNodeKey);
            result.Add(new(row.Id, node is null ? null : Configuration(node).TaskTypeId, row.ActivityNodeKey, row.Name, visit, row.Status.ToString(),
                row.Phase, row.BusinessStatus, row.StartedAt, row.CompletedAt ?? row.FailedAt,
                inProgress && row.Status == ActivityInstanceStatus.Active));
        }
        return result;
    }

    private async Task<ActivityHeaderDto> HeaderAsync(WorkflowInstance root, WorkflowVersion version, ActivityDetailAccess access, CancellationToken ct)
    {
        var definition = await db.WorkflowDefinitions.AsNoTracking().Where(d => d.Id == version.WorkflowDefinitionId)
            .Select(d => new { d.Id, d.Name, d.NameAr }).SingleAsync(ct);
        OrgUnitName? department = null;
        if (root.DepartmentCode is { } code)
            department = (await directory.GetUnitNamesAsync(OrgUnitLevels.Department, [code], ct))?.GetValueOrDefault(code);
        var starter = root.StartedByUserId is Guid user
            ? await db.Participants.AsNoTracking().Where(p => p.UserId == user).Select(p => p.DisplayName).FirstOrDefaultAsync(ct)
            : null;
        return new(root.Id, definition.Id, definition.Name, definition.NameAr, root.Status.ToString(), root.BusinessStatus, root.CorrelationId,
            root.Priority, root.DepartmentCode, department?.NameEn, department?.NameAr, root.DueAt, root.Notes, root.Latitude, root.Longitude,
            root.Address, await WorkflowWorkspace.LocationPartsAsync(directory, root.Location, ct), root.StartedAt, starter, root.CompletedAt,
            access.MayManage && EditableStatuses.Contains(root.Status));
    }

    /// <summary>
    /// The steps a Task Type visit owns: its own approval tasks (designs before Task Type children), then every step of the
    /// sub-workflows started for this visit and of what those call, in start order. A nested Task Type owns its own subtree.
    /// </summary>
    private async Task<List<(WorkflowInstance Instance, ActivityInstance Execution)>> OwnedStepsAsync(WorkflowInstance root, ActivityInstance visit,
        CancellationToken ct)
    {
        var steps = new List<(WorkflowInstance, ActivityInstance)>();
        var scope = await ScopeAsync(ct);
        if (await db.WorkItems.AsNoTracking().AnyAsync(w => w.ActivityInstanceId == visit.Id, ct)) steps.Add((root, visit));
        var owners = new List<(Guid Parent, Guid Owner)> { (root.Id, visit.Id) };
        for (var depth = 0; owners.Count > 0 && depth < MaxDepth; depth++)
        {
            var parents = owners.Select(o => o.Parent).Distinct().ToList();
            var ownerIds = owners.Select(o => o.Owner).ToHashSet();
            var children = (await db.WorkflowInstances.AsNoTracking()
                    .Where(i => i.OrganizationId == root.OrganizationId && i.ParentInstanceId != null && parents.Contains(i.ParentInstanceId.Value)
                        && i.ParentActivityInstanceId != null)
                    .ToListAsync(ct))
                .Where(i => ownerIds.Contains(i.ParentActivityInstanceId!.Value)).ToList();
            owners = [];
            foreach (var child in children)
            {
                var rows = await db.ActivityInstances.AsNoTracking()
                    .Where(a => a.WorkflowInstanceId == child.Id && a.Status != ActivityInstanceStatus.Pending).ToListAsync(ct);
                // Same rule as a task read: a step's own run must be in coverage, so its tasks and forms are never preloaded.
                if (WorkflowScopeFilter.Allows(child, scope))
                    steps.AddRange(rows.Where(r => r.ActivityType == ActivityType.UserTask).Select(r => (child, r)));
                owners.AddRange(rows.Where(r => r.ActivityType == ActivityType.CallActivity).Select(r => (child.Id, r.Id)));
            }
        }
        return steps.OrderBy(s => s.Item2.StartedAt).ThenBy(s => s.Item2.Id).ToList();
    }

    private async Task<IReadOnlyList<ActivityStepDto>> StepsAsync(WorkflowInstance root,
        IReadOnlyList<(WorkflowInstance Instance, ActivityInstance Execution)> steps, Guid actor, ActivityDetailAccess access, CancellationToken ct,
        Guid? onlyItem = null)
    {
        if (steps.Count == 0) return [];
        var executionIds = steps.Select(s => s.Execution.Id).ToList();
        var items = await db.WorkItems.AsNoTracking()
            .Where(w => executionIds.Contains(w.ActivityInstanceId) && (onlyItem == null || w.Id == onlyItem))
            .OrderBy(w => w.CreatedAt).ToListAsync(ct);
        var holders = await HoldersAsync(items, ct);
        var scope = await ScopeAsync(ct);
        var running = new Dictionary<Guid, bool>();
        var result = new List<ActivityStepDto>(steps.Count);
        foreach (var (instance, execution) in steps)
        {
            var version = await VersionAsync(instance.PinnedWorkflowVersionId, ct);
            var node = version.Activities.FirstOrDefault(a => a.NodeKey == execution.ActivityNodeKey);
            var config = node is null ? new BusinessActivityConfiguration() : Configuration(node);
            if (!running.TryGetValue(instance.Id, out var canRun))
                running[instance.Id] = canRun = await WorkflowTreeGuard.CanRunAsync(db, instance.Id, ct);
            var tasks = new List<ActivityStepTaskDto>();
            foreach (var item in items.Where(w => w.ActivityInstanceId == execution.Id))
            {
                var task = await WorkflowWorkspace.DescribeTaskAsync(db, assembler, groups, roleAssignments, instance, scope, config, canRun, item, actor, ct);
                if (!access.MayAct) task = task with { CanAct = false, DisabledReason = FollowOnly };
                var holder = holders[item.Id];
                tasks.Add(new(task.Task, task.CanAct, task.DisabledReason, task.CompletionBlocked, holder.AssignedTo, item.AssignedTeamId,
                    holder.TeamName, holder.ClaimedBy, holder.CompletedBy));
            }
            result.Add(new(execution.Id, instance.Id, await ExecutionNameAsync(instance, version, ct),
                instance.Id != root.Id && instance.ParentInstanceId != root.Id, execution.ActivityNodeKey, execution.Name,
                execution.ActivityType.ToString(), execution.Status.ToString(), execution.Phase, execution.BusinessStatus, execution.StartedAt,
                execution.CompletedAt ?? execution.FailedAt, execution.DueAt, tasks));
        }
        return result;
    }

    private async Task<string> ExecutionNameAsync(WorkflowInstance instance, WorkflowVersion version, CancellationToken ct)
    {
        if (!_executionNames.TryGetValue(instance.Id, out var name))
            _executionNames[instance.Id] = name = await db.WorkflowDefinitions.AsNoTracking()
                .Where(d => d.Id == version.WorkflowDefinitionId).Select(d => d.Name).SingleAsync(ct);
        return name;
    }

    private sealed record Holder(string? AssignedTo, string? TeamName, string? ClaimedBy, string? CompletedBy);

    /// <summary>Who holds each task: its group or roles, a field team, who claimed and who completed it — names only.</summary>
    private async Task<Dictionary<Guid, Holder>> HoldersAsync(IReadOnlyList<WorkItem> items, CancellationToken ct)
    {
        var groupIds = items.Select(i => i.AssignmentGroupId).Where(g => g != Guid.Empty).Distinct().ToList();
        var groupNames = groupIds.Count == 0 ? new Dictionary<Guid, string>() : await db.AssignmentGroups.AsNoTracking().Where(g => groupIds.Contains(g.Id))
            .ToDictionaryAsync(g => g.Id, g => g.Name, ct);
        var roleNames = roleAssignments is null || items.Count == 0
            ? new Dictionary<Guid, string>() : await roleAssignments.NamesAsync(items.Select(i => i.Id).ToList(), ct);
        var teamIds = items.Select(i => i.AssignedTeamId).OfType<Guid>().Distinct().ToList();
        var teams = teamIds.Count == 0 ? new Dictionary<Guid, string>()
            : (await directory.GetTeamsAsync(teamIds, ct)).ToDictionary(t => t.Key, t => t.Value.Name);
        var userIds = items.SelectMany(i => new[] { i.ClaimedByUserId, i.CompletedByUserId }).OfType<Guid>().Distinct().ToList();
        var people = userIds.Count == 0 ? new Dictionary<Guid, string>()
            : (await db.Participants.AsNoTracking().Where(p => userIds.Contains(p.UserId)).Select(p => new { p.UserId, p.DisplayName }).ToListAsync(ct))
                .GroupBy(p => p.UserId).ToDictionary(g => g.Key, g => g.First().DisplayName);
        return items.ToDictionary(i => i.Id, i => new Holder(
            i.AssignmentGroupId != Guid.Empty ? groupNames.GetValueOrDefault(i.AssignmentGroupId) : roleNames.GetValueOrDefault(i.Id),
            i.AssignedTeamId is Guid team ? teams.GetValueOrDefault(team) : null,
            i.ClaimedByUserId is Guid claimer ? people.GetValueOrDefault(claimer) : null,
            i.CompletedByUserId is Guid completer ? people.GetValueOrDefault(completer) : null));
    }

    private static BusinessActivityConfiguration Configuration(ActivityDefinition node)
    {
        try { return IntegrationJson.Read<BusinessActivityConfiguration>(node.ConfigurationJson); }
        catch (System.Text.Json.JsonException) { return new(); }
    }
}
