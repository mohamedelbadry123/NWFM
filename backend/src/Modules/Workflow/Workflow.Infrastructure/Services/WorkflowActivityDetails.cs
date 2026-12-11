using Microsoft.EntityFrameworkCore;
using NWFM.Shared.Abstractions;
using NWFM.Shared.Integration.Organization;
using NWFM.Shared.Integration.Workflow;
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
/// The field activity reads behind <c>GET api/workflow/activities/{id}</c> and its sub-resources. A Task Type visit owns
/// exactly the sub-workflows started for it (and what they call), so steps are never attributed across visits; the
/// root's own steps belong to no Task Type. What is current comes from the executions' state. A run outside the
/// caller's coverage contributes no step, task or form, though what it calls is still followed.
/// </summary>
internal sealed class WorkflowActivityDetails(WorkflowDbContext db, ICurrentTenant tenant, IOrgScopeProvider scopes, IOrgDirectory directory,
    IWorkflowVersionRepository versions, IWorkItemDtoAssembler assembler, IWorkflowGroupDirectory groups, IWorkItemMoreInfo moreInfo,
    IWorkflowRoleAssignments? roleAssignments = null, IWorkflowTaskTypeCatalog? taskTypes = null) : IWorkflowActivityDetails
{
    /// <summary>The engine's own nesting limit; deeper trees are rejected at publication.</summary>
    private const int MaxDepth = 16;

    private static readonly WorkflowInstanceStatus[] EditableStatuses =
        [WorkflowInstanceStatus.Pending, WorkflowInstanceStatus.Running, WorkflowInstanceStatus.Suspended];

    internal static readonly Error NotFound = ActivityDetailErrors.NotFound;

    private const string FollowOnly = "Your account can follow this activity but cannot perform task actions.";

    private OrgScopeSet? _scope;
    private readonly Dictionary<Guid, WorkflowVersion> _versions = [];
    private readonly Dictionary<Guid, string> _executionNames = [];

    /// <summary>A step execution with the run holding it and the call step that started that run (null: the owner did).</summary>
    private sealed record OwnedStep(WorkflowInstance Instance, ActivityInstance Execution, Guid? ParentStep = null, int Depth = 0);

    public async Task<Result<ActivityDetailsDto>> DetailsAsync(Guid instanceId, Guid actor, ActivityDetailAccess access, CancellationToken ct)
    {
        var root = await RootAsync(instanceId, ct);
        if (root is null) return Result.Failure<ActivityDetailsDto>(NotFound);
        var version = await VersionAsync(root.PinnedWorkflowVersionId, ct);
        var rows = await RootRowsAsync(root, ct);
        var visits = Visits(root, version, rows);
        var rootCalls = rows.Where(r => r.ActivityType == ActivityType.CallActivity && r.Status != ActivityInstanceStatus.Pending).ToList();

        // The whole tree once: every visit's subtree and the request's own calls, level by level.
        var owned = await OwnedStepsAsync(root, rows, [.. visits.Select(v => v.ExecutionId), .. rootCalls.Select(c => c.Id)], ct);
        var rootSteps = rows.Where(r => r.ActivityType == ActivityType.UserTask && r.Status != ActivityInstanceStatus.Pending)
            .Select(r => new OwnedStep(root, r))
            .Concat(rootCalls.Select(c => new OwnedStep(root, c)))
            .Concat(rootCalls.SelectMany(c => owned[c.Id]))
            .OrderBy(s => s.Execution.StartedAt).ThenBy(s => s.Execution.Id).ToList();
        var everyStep = visits.SelectMany(v => owned[v.ExecutionId]).Concat(rootSteps).ToList();
        var steps = (await StepsAsync(root, everyStep, actor, access, ct)).ToDictionary(s => s.StepExecutionId);

        var panels = visits.Count == 0 ? null : await moreInfo.ReadInstanceTaskTypesAsync(tenant.OrganizationId, root.Id, actor, ct);
        var infoByVisit = panels is { IsSuccess: true } ? panels.Value.GroupBy(p => p.TaskTypeExecutionId).ToDictionary(g => g.Key, g => g.First())
            : new Dictionary<Guid, TaskTypeMoreInfoDto>();
        var types = await TaskTypeInfoAsync(visits, ct);
        var details = visits.Select(v => Detail(v, rows, infoByVisit.GetValueOrDefault(v.ExecutionId), types,
            owned[v.ExecutionId].Select(s => s.Execution.Id).Where(steps.ContainsKey).Select(id => steps[id]).ToList())).ToList();

        return Result.Success(new ActivityDetailsDto(await HeaderAsync(root, version, access, ct), ActivityCurrentStates.Of(visits.Count(v => v.IsCurrent)),
            details, rootSteps.Select(s => s.Execution.Id).Where(steps.ContainsKey).Select(id => steps[id]).ToList(),
            ActivityMapBuilder.Build(root, version, rows)));
    }

    public async Task<Result<ActivityTaskTypeViewDto>> TaskTypeAsync(Guid instanceId, ActivityTaskTypeSelector selector, Guid actor,
        ActivityDetailAccess access, CancellationToken ct)
    {
        if (selector is { VisitId: not null, WorkItemId: not null }) return Result.Failure<ActivityTaskTypeViewDto>(ActivityDetailErrors.SelectorConflict);
        var root = await RootAsync(instanceId, ct);
        if (root is null) return Result.Failure<ActivityTaskTypeViewDto>(NotFound);
        var version = await VersionAsync(root.PinnedWorkflowVersionId, ct);
        var rows = await RootRowsAsync(root, ct);
        var visits = Visits(root, version, rows);
        var current = visits.Where(v => v.IsCurrent).ToList();

        ActivityTaskTypeVisitDto? visit;
        if (selector.IsCurrent)
        {
            // The server never picks one of several current visits.
            visit = current.Count == 1 ? current[0] : null;
        }
        else
        {
            var executionId = selector.VisitId;
            if (selector.WorkItemId is Guid workItemId)
            {
                var owner = await OwnerOfWorkItemAsync(root, workItemId, ct);
                if (owner.IsFailure) return Result.Failure<ActivityTaskTypeViewDto>(owner.Error);
                executionId = owner.Value;
            }
            // Only a visited Task Type execution of this very root: another root's, a step's or an unvisited one is unknown here.
            visit = visits.FirstOrDefault(v => v.ExecutionId == executionId);
            if (visit is null) return Result.Failure<ActivityTaskTypeViewDto>(NotFound);
        }

        ActivityTaskTypeDetailDto? detail = null;
        if (visit is not null)
        {
            var owned = (await OwnedStepsAsync(root, rows, [visit.ExecutionId], ct))[visit.ExecutionId];
            var steps = await StepsAsync(root, owned, actor, access, ct);
            var info = await moreInfo.ReadTaskTypeAsync(tenant.OrganizationId, root.Id, visit.ExecutionId, actor, ct);
            detail = Detail(visit, rows, info is { IsSuccess: true } ? info.Value : null, await TaskTypeInfoAsync([visit], ct), steps);
        }
        // Without a selector the root's own open steps come too (designs without Task Types); they belong to no visit.
        IReadOnlyList<ActivityStepDto> rootSteps = [];
        if (selector.IsCurrent)
            rootSteps = await StepsAsync(root, rows.Where(r => r.ActivityType == ActivityType.UserTask && r.Status == ActivityInstanceStatus.Active)
                .Select(r => new OwnedStep(root, r)).ToList(), actor, access, ct);
        return Result.Success(new ActivityTaskTypeViewDto(await HeaderAsync(root, version, access, ct), ActivityCurrentStates.Of(current.Count),
            current, detail, rootSteps, ActivityMapBuilder.Build(root, version, rows)));
    }

    /// <summary>
    /// The root execution owning a task of this root, up the runs' parent links. A task of another tenant or root, or
    /// whose own run is outside coverage, is not found alike; one the request itself owns has no Task Type.
    /// </summary>
    private async Task<Result<Guid>> OwnerOfWorkItemAsync(WorkflowInstance root, Guid workItemId, CancellationToken ct)
    {
        var item = await db.WorkItems.AsNoTracking()
            .FirstOrDefaultAsync(w => w.Id == workItemId && w.OrganizationId == tenant.OrganizationId, ct);
        if (item is null) return Result.Failure<Guid>(NotFound);
        var instance = await db.WorkflowInstances.AsNoTracking()
            .FirstOrDefaultAsync(i => i.Id == item.WorkflowInstanceId && i.OrganizationId == tenant.OrganizationId, ct);
        // The task's own run must be in coverage, as for the grid's per-task read.
        if (instance is null || !WorkflowScopeFilter.Allows(instance, await ScopeAsync(ct))) return Result.Failure<Guid>(NotFound);

        Guid owner;
        if (instance.Id == root.Id)
        {
            owner = item.ActivityInstanceId;
        }
        else
        {
            // Up the runs' parent links to the root: the execution there that started the chain is the owner.
            var run = instance;
            Guid? reached = null;
            for (var depth = 0; depth < MaxDepth && run.ParentInstanceId is Guid parentId && run.ParentActivityInstanceId is Guid started; depth++)
            {
                if (parentId == root.Id) { reached = started; break; }
                var parent = await db.WorkflowInstances.AsNoTracking()
                    .FirstOrDefaultAsync(i => i.Id == parentId && i.OrganizationId == tenant.OrganizationId, ct);
                if (parent is null) break;
                run = parent;
            }
            if (reached is null) return Result.Failure<Guid>(NotFound);
            owner = reached.Value;
        }

        var execution = await db.ActivityInstances.AsNoTracking()
            .FirstOrDefaultAsync(a => a.Id == owner && a.WorkflowInstanceId == root.Id, ct);
        if (execution is null) return Result.Failure<Guid>(NotFound);
        return execution.ActivityType == ActivityType.MainActivity ? Result.Success(execution.Id) : Result.Failure<Guid>(ActivityDetailErrors.NoTaskType);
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
        return Result.Success((await StepsAsync(root, [new OwnedStep(instance, execution)], actor, access, ct, workItemId)).Single());
    }

    private async Task<OrgScopeSet> ScopeAsync(CancellationToken ct) => _scope ??= await scopes.GetCurrentUserScopeAsync(ct);

    /// <summary>Only a root in this tenant and in the caller's coverage; anything else is indistinguishable from missing.</summary>
    private async Task<WorkflowInstance?> RootAsync(Guid instanceId, CancellationToken ct)
    {
        var root = await db.WorkflowInstances.AsNoTracking()
            .FirstOrDefaultAsync(i => i.Id == instanceId && i.OrganizationId == tenant.OrganizationId, ct);
        return root is { ParentInstanceId: null } && WorkflowScopeFilter.Allows(root, await ScopeAsync(ct)) ? root : null;
    }

    private Task<List<ActivityInstance>> RootRowsAsync(WorkflowInstance root, CancellationToken ct) =>
        db.ActivityInstances.AsNoTracking().Where(a => a.WorkflowInstanceId == root.Id).ToListAsync(ct);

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

    private static ActivityTaskTypeDetailDto Detail(ActivityTaskTypeVisitDto visit, IReadOnlyList<ActivityInstance> rows, TaskTypeMoreInfoDto? info,
        IReadOnlyDictionary<Guid, ActivityTaskTypeInfoDto> types, IReadOnlyList<ActivityStepDto> steps) =>
        new(visit, visit.TaskTypeId is Guid type ? types.GetValueOrDefault(type) : null, rows.Single(r => r.Id == visit.ExecutionId).DueAt, info, steps);

    /// <summary>The visits' Task Types' general information, in one catalog read.</summary>
    private async Task<IReadOnlyDictionary<Guid, ActivityTaskTypeInfoDto>> TaskTypeInfoAsync(IReadOnlyList<ActivityTaskTypeVisitDto> visits,
        CancellationToken ct)
    {
        var ids = visits.Select(v => v.TaskTypeId).OfType<Guid>().Distinct().ToList();
        if (taskTypes is null || ids.Count == 0) return new Dictionary<Guid, ActivityTaskTypeInfoDto>();
        return (await taskTypes.DescribeAsync(ids, ct)).ToDictionary(t => t.Id,
            t => new ActivityTaskTypeInfoDto(t.Id, t.Code, t.NameEn, t.NameAr, t.DescriptionEn, t.DescriptionAr, t.IsActive));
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
    /// The steps each owner (a Task Type visit, or a call step of the request itself) owns: a visit's own approval
    /// execution (designs before Task Type children), then every step and call step of the runs started for it and of
    /// what those call, in start order. A nested Task Type owns its own subtree. The tree is read one level at a time
    /// for every owner together, so asking for all visits costs no more queries than asking for one.
    /// </summary>
    private async Task<Dictionary<Guid, List<OwnedStep>>> OwnedStepsAsync(WorkflowInstance root, IReadOnlyList<ActivityInstance> rootRows,
        IReadOnlyList<Guid> owners, CancellationToken ct)
    {
        var result = owners.Distinct().ToDictionary(o => o, _ => new List<OwnedStep>());
        if (result.Count == 0) return result;
        var scope = await ScopeAsync(ct);

        var ownerRows = rootRows.Where(r => result.ContainsKey(r.Id)).ToList();
        var approvalIds = ownerRows.Where(r => r.ActivityType == ActivityType.MainActivity).Select(r => r.Id).ToList();
        List<Guid> withTasks = approvalIds.Count == 0 ? [] : await db.WorkItems.AsNoTracking().Where(w => approvalIds.Contains(w.ActivityInstanceId))
            .Select(w => w.ActivityInstanceId).Distinct().ToListAsync(ct);
        foreach (var row in ownerRows.Where(r => withTasks.Contains(r.Id))) result[row.Id].Add(new(root, row));

        // A run started by a root call step is shown under that call; a Task Type's runs sit directly under the visit.
        var frontier = ownerRows.Select(r => (Parent: root.Id, Started: r.Id, Top: r.Id,
            Call: r.ActivityType == ActivityType.CallActivity ? r.Id : (Guid?)null, Depth: r.ActivityType == ActivityType.CallActivity ? 1 : 0)).ToList();
        for (var level = 0; frontier.Count > 0 && level < MaxDepth; level++)
        {
            var parents = frontier.Select(f => f.Parent).Distinct().ToList();
            var byStarter = frontier.ToDictionary(f => f.Started);
            var children = (await db.WorkflowInstances.AsNoTracking()
                    .Where(i => i.OrganizationId == root.OrganizationId && i.ParentInstanceId != null && parents.Contains(i.ParentInstanceId.Value)
                        && i.ParentActivityInstanceId != null)
                    .ToListAsync(ct))
                .Where(i => byStarter.ContainsKey(i.ParentActivityInstanceId!.Value)).ToList();
            frontier = [];
            if (children.Count == 0) break;
            var childIds = children.Select(c => c.Id).ToList();
            var rows = await db.ActivityInstances.AsNoTracking()
                .Where(a => childIds.Contains(a.WorkflowInstanceId) && a.Status != ActivityInstanceStatus.Pending).ToListAsync(ct);
            foreach (var child in children)
            {
                var owner = byStarter[child.ParentActivityInstanceId!.Value];
                var own = rows.Where(r => r.WorkflowInstanceId == child.Id).ToList();
                // Same rule as a task read: a step's own run must be in coverage, so its tasks and forms are never preloaded.
                if (WorkflowScopeFilter.Allows(child, scope))
                    result[owner.Top].AddRange(own.Where(r => r.ActivityType is ActivityType.UserTask or ActivityType.CallActivity)
                        .Select(r => new OwnedStep(child, r, owner.Call, owner.Depth)));
                frontier.AddRange(own.Where(r => r.ActivityType == ActivityType.CallActivity)
                    .Select(r => (child.Id, r.Id, owner.Top, (Guid?)r.Id, owner.Depth + 1)));
            }
        }
        foreach (var key in result.Keys.ToList())
            result[key] = result[key].OrderBy(s => s.Execution.StartedAt).ThenBy(s => s.Execution.Id).ToList();
        return result;
    }

    private async Task<IReadOnlyList<ActivityStepDto>> StepsAsync(WorkflowInstance root, IReadOnlyList<OwnedStep> steps, Guid actor,
        ActivityDetailAccess access, CancellationToken ct, Guid? onlyItem = null)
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
        foreach (var (instance, execution, parentStep, depth) in steps)
        {
            var version = await VersionAsync(instance.PinnedWorkflowVersionId, ct);
            var node = version.Activities.FirstOrDefault(a => a.NodeKey == execution.ActivityNodeKey);
            var config = node is null ? new BusinessActivityConfiguration() : Configuration(node);
            var tasks = new List<ActivityStepTaskDto>();
            foreach (var item in items.Where(w => w.ActivityInstanceId == execution.Id))
            {
                if (!running.TryGetValue(instance.Id, out var canRun))
                    running[instance.Id] = canRun = await WorkflowTreeGuard.CanRunAsync(db, instance.Id, ct);
                var task = await WorkflowWorkspace.DescribeTaskAsync(db, assembler, groups, roleAssignments, instance, scope, config, canRun, item, actor, ct,
                    formPreviews: true);
                if (!access.MayAct) task = task with { CanAct = false, DisabledReason = FollowOnly };
                var holder = holders[item.Id];
                tasks.Add(new(task.Task, task.CanAct, task.DisabledReason, task.CompletionBlocked, holder.AssignedTo, item.AssignedTeamId,
                    holder.TeamName, holder.ClaimedBy, holder.CompletedBy));
            }
            result.Add(new(execution.Id, instance.Id, await ExecutionNameAsync(instance, version, ct),
                instance.Id != root.Id && instance.ParentInstanceId != root.Id, execution.ActivityNodeKey, execution.Name,
                execution.ActivityType.ToString(), execution.Status.ToString(), execution.Phase, execution.BusinessStatus, execution.StartedAt,
                execution.CompletedAt ?? execution.FailedAt, execution.DueAt, tasks, parentStep, depth));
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
