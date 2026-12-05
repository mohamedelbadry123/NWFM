using MediatR;
using Microsoft.EntityFrameworkCore;
using NWFM.Shared.Abstractions;
using NWFM.Shared.Integration.Organization;
using NWFM.Shared.Integration.Workflow;
using NWFM.Shared.Organization;
using NWFM.Shared.Results;
using Workflow.Application.Abstractions;
using Workflow.Application.Integrations;
using Workflow.Application.Workspace;
using Workflow.Domain.Entities;
using Workflow.Domain.Enums;
using Workflow.Domain.Repositories;
using Workflow.Infrastructure.Persistence;

namespace Workflow.Infrastructure.Services;

/// <summary>
/// Read model for the operations application. It answers "what is waiting, where, and for whom" over
/// the same persisted runtime the workspace drives, narrowed by the same coverage rule.
/// </summary>
internal sealed partial class WorkflowOperationsBoard(WorkflowDbContext db, ICurrentTenant tenant, IOrgScopeProvider scopes,
    IWorkflowWorkspace workspace, IWorkflowAssignmentGroupRepository groupRepository, IOrgDirectory directory, ISender sender,
    IWorkflowRoleAssignments? roleAssignments = null, IWorkflowRoleDirectory? roleDirectory = null) : IWorkflowOperationsBoard
{
    /// <summary>The engine's own nesting limit; deeper trees are rejected at publication.</summary>
    private const int MaxDepth = 16;
    private const int MaxRows = 500;

    private static readonly WorkflowInstanceStatus[] ActiveStatuses =
        [WorkflowInstanceStatus.Pending, WorkflowInstanceStatus.Running, WorkflowInstanceStatus.Suspended];
    private static readonly WorkflowInstanceStatus[] ClosedStatuses =
        [WorkflowInstanceStatus.Cancelled, WorkflowInstanceStatus.Failed];

    private OrgScopeSet? _scope;
    private async Task<OrgScopeSet> ScopeAsync(CancellationToken ct) => _scope ??= await scopes.GetCurrentUserScopeAsync(ct);

    private async Task<IQueryable<WorkflowInstance>> VisibleAsync(CancellationToken ct) =>
        db.WorkflowInstances.AsNoTracking().Where(WorkflowScopeFilter.ForScope(await ScopeAsync(ct)));

    public async Task<OperationsSummary> SummaryAsync(Guid actor, CancellationToken ct)
    {
        var visible = await VisibleAsync(ct);
        var counts = await (from i in visible
                            where i.ParentInstanceId == null
                            join v in db.WorkflowVersions on i.PinnedWorkflowVersionId equals v.Id
                            group i by new { v.WorkflowDefinitionId, i.Status } into g
                            select new { g.Key.WorkflowDefinitionId, g.Key.Status, Count = g.Count() }).ToListAsync(ct);
        var startedByMe = await visible.CountAsync(i => i.ParentInstanceId == null && i.StartedByUserId == actor
            && ActiveStatuses.Contains(i.Status), ct);

        var open = await (from w in db.WorkItems.AsNoTracking()
                          join i in visible on w.WorkflowInstanceId equals i.Id
                          where w.Status == WorkItemStatus.Pending || w.Status == WorkItemStatus.Claimed
                          select new { w.Id, w.AssignmentGroupId, w.AssignedTeamId, w.Status, w.ClaimedByUserId, w.DueAt }).ToListAsync(ct);
        var myTeam = await MyTeamAsync(actor, ct);
        var myGroups = (await groupRepository.GetGroupIdsForUserAsync(actor, tenant.OrganizationId, ct)).ToHashSet();
        var byRole = roleAssignments is null ? [] :
            (await roleAssignments.AvailableAsync(tenant.OrganizationId, actor, false, ct)).Select(w => w.Id).ToHashSet();
        var now = DateTime.UtcNow;

        var workflows = (await workspace.CatalogAsync(ct)).Select(w => new OperationsWorkflowCount(w.Id, w.Name, w.NameAr,
            counts.Where(c => c.WorkflowDefinitionId == w.Id && ActiveStatuses.Contains(c.Status)).Sum(c => c.Count),
            counts.Where(c => c.WorkflowDefinitionId == w.Id && c.Status == WorkflowInstanceStatus.Completed).Sum(c => c.Count))).ToList();

        return new OperationsSummary(
            counts.Where(c => ActiveStatuses.Contains(c.Status)).Sum(c => c.Count),
            counts.Where(c => c.Status == WorkflowInstanceStatus.Completed).Sum(c => c.Count),
            startedByMe,
            open.Count,
            open.Count(w => w.Status == WorkItemStatus.Pending && (w.AssignedTeamId is Guid team
                ? team == myTeam
                : myGroups.Contains(w.AssignmentGroupId) || byRole.Contains(w.Id))),
            open.Count(w => w.Status == WorkItemStatus.Claimed && w.ClaimedByUserId == actor),
            open.Count(w => w.DueAt < now),
            workflows);
    }

    public async Task<IReadOnlyList<OperationsInstanceRow>> InstancesAsync(Guid? definitionId, OperationsInstanceQuery query, Guid actor, CancellationToken ct)
    {
        var rootRows = await RootsAsync(definitionId, query, Math.Clamp(query.Take, 1, MaxRows), ct);
        if (rootRows.Count == 0) return [];

        var rootOf = await TreeAsync(rootRows.Select(r => r.Id), ct);
        var steps = await OpenStepsAsync(rootOf, actor, ct);
        var ids = rootOf.Keys.ToList();
        var active = await db.ActivityInstances.AsNoTracking()
            .Where(a => ids.Contains(a.WorkflowInstanceId) && a.Status == ActivityInstanceStatus.Active)
            .Select(a => new { a.WorkflowInstanceId, a.Name, a.StartedAt }).ToListAsync(ct);
        var starters = await NamesAsync(rootRows.Where(r => r.StartedByUserId != null).Select(r => r.StartedByUserId!.Value), ct);
        var versionIds = rootRows.Select(r => r.PinnedWorkflowVersionId).Distinct().ToList();
        var workflows = (await (from v in db.WorkflowVersions.AsNoTracking()
                                where versionIds.Contains(v.Id)
                                join d in db.WorkflowDefinitions on v.WorkflowDefinitionId equals d.Id
                                select new { v.Id, DefinitionId = d.Id, d.Name }).ToListAsync(ct)).ToDictionary(x => x.Id);
        var types = await ActivityTypesAsync(versionIds, ct);

        var rows = rootRows.Select(root => new OperationsInstanceRow(root.Id,
            workflows.GetValueOrDefault(root.PinnedWorkflowVersionId)?.DefinitionId ?? Guid.Empty,
            workflows.GetValueOrDefault(root.PinnedWorkflowVersionId)?.Name ?? string.Empty, root.Status.ToString(), root.CorrelationId,
            root.StartedAt, root.CompletedAt, root.StartedByUserId,
            root.StartedByUserId is Guid starter ? starters.GetValueOrDefault(starter) : null, root.Location,
            active.Where(a => rootOf[a.WorkflowInstanceId] == root.Id).OrderBy(a => a.StartedAt).Select(a => a.Name).Distinct().ToList(),
            steps.Where(s => rootOf[s.InstanceId] == root.Id).ToList(), root.Priority, root.DepartmentCode, root.DueAt,
            types.GetValueOrDefault(root.PinnedWorkflowVersionId), root.BusinessStatus)).ToList();
        return query.OnlyMine
            ? rows.Where(r => r.CurrentSteps.Any(s => s.ClaimedByMe || s.Eligible && s.Status == nameof(WorkItemStatus.Pending))).ToList()
            : rows;
    }

    public async Task<IReadOnlyList<int>> InstanceCountsAsync(IReadOnlyList<(Guid? DefinitionId, OperationsInstanceQuery Query)> queries,
        Guid actor, CancellationToken ct)
    {
        var counts = new List<int>(queries.Count);
        foreach (var (definitionId, query) in queries)
            counts.Add(query.OnlyMine
                // "Only mine" depends on who may take each open step, which only the full rows know.
                ? (await InstancesAsync(definitionId, query with { Take = MaxRows }, actor, ct)).Count
                : (await RootsAsync(definitionId, query, MaxRows, ct)).Count);
        return counts;
    }

    /// <summary>The root requests a field-activities query selects, newest first.</summary>
    private async Task<List<WorkflowInstance>> RootsAsync(Guid? definitionId, OperationsInstanceQuery query, int take, CancellationToken ct)
    {
        var roots = (await VisibleAsync(ct)).Where(i => i.ParentInstanceId == null);
        roots = await NarrowAsync(roots, definitionId, query.ActivityTypeCode, ct);
        roots = (query.Status ?? "active").ToLowerInvariant() switch
        {
            "all" => roots,
            "completed" => roots.Where(i => i.Status == WorkflowInstanceStatus.Completed),
            "closed" => roots.Where(i => ClosedStatuses.Contains(i.Status)),
            _ => roots.Where(i => ActiveStatuses.Contains(i.Status)),
        };
        if (!string.IsNullOrWhiteSpace(query.Search))
        {
            var search = query.Search.Trim();
            roots = roots.Where(i => i.CorrelationId != null && i.CorrelationId.Contains(search));
        }
        roots = Filter(roots, query);
        return await roots.OrderByDescending(i => i.StartedAt).Take(take).ToListAsync(ct);
    }

    /// <summary>Keeps the roots of one main workflow and/or whose pinned version declares the given Field Activity Type.</summary>
    private async Task<IQueryable<WorkflowInstance>> NarrowAsync(IQueryable<WorkflowInstance> roots, Guid? definitionId,
        string? activityTypeCode, CancellationToken ct)
    {
        if (definitionId is Guid definition)
            roots = from i in roots
                    join v in db.WorkflowVersions on i.PinnedWorkflowVersionId equals v.Id
                    where v.WorkflowDefinitionId == definition
                    select i;
        if (string.IsNullOrWhiteSpace(activityTypeCode)) return roots;

        var code = activityTypeCode.Trim();
        var used = await roots.Select(i => i.PinnedWorkflowVersionId).Distinct().ToListAsync(ct);
        var matching = (await ActivityTypesAsync(used, ct))
            .Where(t => string.Equals(t.Value, code, StringComparison.OrdinalIgnoreCase)).Select(t => t.Key).ToList();
        return roots.Where(i => matching.Contains(i.PinnedWorkflowVersionId));
    }

    private readonly Dictionary<Guid, string?> _activityTypes = [];

    /// <summary>
    /// The Field Activity Type code each workflow version declares in its settings (null when it declares none or
    /// its settings cannot be read). Versions are immutable once published, so answers are kept for the request.
    /// </summary>
    private async Task<IReadOnlyDictionary<Guid, string?>> ActivityTypesAsync(IReadOnlyCollection<Guid> versionIds, CancellationToken ct)
    {
        var missing = versionIds.Where(id => !_activityTypes.ContainsKey(id)).Distinct().ToList();
        if (missing.Count > 0)
        {
            var versions = await db.WorkflowVersions.AsNoTracking().Where(v => missing.Contains(v.Id))
                .Select(v => new { v.Id, v.WorkspaceJson }).ToListAsync(ct);
            foreach (var id in missing) _activityTypes[id] = null;
            foreach (var version in versions)
            {
                try { _activityTypes[version.Id] = WorkflowWorkspaceDefinition.Read(version.WorkspaceJson)?.FieldActivityCode; }
                catch (System.Text.Json.JsonException) { }
            }
        }
        return versionIds.Distinct().ToDictionary(id => id, id => _activityTypes[id]);
    }

    public async Task<Result<IReadOnlyList<OperationsTaskAudience>>> AudienceAsync(Guid instanceId, CancellationToken ct)
    {
        if (!await CanViewAsync(instanceId, ct))
            return Result.Failure<IReadOnlyList<OperationsTaskAudience>>(new Error("Workflow.Workspace.Invalid", "Instance not found."));
        var rootOf = await TreeAsync([instanceId], ct);
        var ids = rootOf.Keys.ToList();
        var items = await (from w in db.WorkItems.AsNoTracking()
                           where ids.Contains(w.WorkflowInstanceId) && (w.Status == WorkItemStatus.Pending || w.Status == WorkItemStatus.Claimed)
                           join a in db.ActivityInstances on w.ActivityInstanceId equals a.Id
                           orderby w.CreatedAt
                           select new { Item = w, a.Name }).ToListAsync(ct);
        if (items.Count == 0) return Result.Success<IReadOnlyList<OperationsTaskAudience>>([]);

        var groupIds = items.Select(i => i.Item.AssignmentGroupId).Where(g => g != Guid.Empty).Distinct().ToList();
        var groupNames = await db.AssignmentGroups.AsNoTracking().Where(g => groupIds.Contains(g.Id)).ToDictionaryAsync(g => g.Id, g => g.Name, ct);
        var now = DateTime.UtcNow;
        // The same active-membership rule the claim check applies, listed instead of tested.
        var members = await (from gm in db.GroupMembers.AsNoTracking()
                             join p in db.Participants on gm.ParticipantId equals p.Id
                             join g in db.AssignmentGroups on gm.AssignmentGroupId equals g.Id
                             where groupIds.Contains(gm.AssignmentGroupId) && p.IsActive && g.IsActive
                                && (gm.ValidFrom == null || gm.ValidFrom <= now) && (gm.ValidTo == null || gm.ValidTo >= now)
                             orderby p.DisplayName
                             select new { gm.AssignmentGroupId, p.UserId, p.DisplayName }).ToListAsync(ct);
        var itemIds = items.Select(i => i.Item.Id).ToList();
        var candidates = await db.WorkItemCandidates.AsNoTracking().Where(c => itemIds.Contains(c.WorkItemId))
            .Select(c => new { c.WorkItemId, c.CandidateType, c.ReferenceId, c.ReferenceKey, c.DisplayName }).ToListAsync(ct);
        var roleNames = roleAssignments is null ? new Dictionary<Guid, string>() : await roleAssignments.NamesAsync(itemIds, ct);
        var claimers = await NamesAsync(items.Where(i => i.Item.ClaimedByUserId != null).Select(i => i.Item.ClaimedByUserId!.Value), ct);
        var teams = await TeamNamesAsync(items.Select(i => i.Item.AssignedTeamId), ct);
        var teamMembers = new Dictionary<Guid, IReadOnlyList<WorkflowTeamMember>>();
        if (roleDirectory is not null)
            foreach (var team in teams.Keys) teamMembers[team] = await roleDirectory.GetTeamMembersAsync(team, ct);

        return Result.Success<IReadOnlyList<OperationsTaskAudience>>(items.Select(row =>
        {
            var item = row.Item;
            var people = item.AssignedTeamId is Guid heldBy
                ? teamMembers.GetValueOrDefault(heldBy, []).Select(m => new OperationsCandidate(m.UserId, m.Name, "Team")).ToList()
                : item.AssignmentGroupId != Guid.Empty
                ? members.Where(m => m.AssignmentGroupId == item.AssignmentGroupId)
                    .Select(m => new OperationsCandidate(m.UserId, m.DisplayName, "Group")).ToList()
                : candidates.Where(c => c.WorkItemId == item.Id)
                    .Select(c => new OperationsCandidate(c.CandidateType == WorkItemCandidateType.User ? c.ReferenceId : null,
                        c.DisplayName ?? c.ReferenceKey ?? c.CandidateType.ToString(), c.CandidateType.ToString())).ToList();
            return new OperationsTaskAudience(item.Id, item.WorkflowInstanceId, row.Name, item.Status.ToString(),
                AssignedTo(item, groupNames, roleNames), item.ClaimedByUserId,
                item.ClaimedByUserId is Guid claimer ? claimers.GetValueOrDefault(claimer) : null, people,
                item.AssignedTeamId, item.AssignedTeamId is Guid t ? teams.GetValueOrDefault(t) : null);
        }).ToList());
    }

    public async Task<bool> CanViewAsync(Guid instanceId, CancellationToken ct)
    {
        var instance = await db.WorkflowInstances.AsNoTracking().FirstOrDefaultAsync(i => i.Id == instanceId, ct);
        return instance is not null && WorkflowScopeFilter.Allows(instance, await ScopeAsync(ct));
    }

    public async Task<bool> CanViewWorkItemAsync(Guid workItemId, CancellationToken ct)
    {
        var instanceId = await db.WorkItems.AsNoTracking().Where(w => w.Id == workItemId).Select(w => (Guid?)w.WorkflowInstanceId).FirstOrDefaultAsync(ct);
        return instanceId is Guid id && await CanViewAsync(id, ct);
    }

    /// <summary>Every instance in the given trees, mapped to the root it belongs to.</summary>
    private async Task<Dictionary<Guid, Guid>> TreeAsync(IEnumerable<Guid> rootIds, CancellationToken ct)
    {
        var rootOf = rootIds.Distinct().ToDictionary(id => id, id => id);
        var frontier = rootOf.Keys.ToList();
        for (var depth = 0; frontier.Count > 0 && depth < MaxDepth; depth++)
        {
            var parents = frontier;
            var children = await db.WorkflowInstances.AsNoTracking()
                .Where(i => i.ParentInstanceId != null && parents.Contains(i.ParentInstanceId.Value))
                .Select(i => new { i.Id, Parent = i.ParentInstanceId!.Value }).ToListAsync(ct);
            foreach (var child in children) rootOf[child.Id] = rootOf[child.Parent];
            frontier = children.Select(c => c.Id).ToList();
        }
        return rootOf;
    }

    private static readonly WorkItemStatus[] OpenItemStatuses = [WorkItemStatus.Pending, WorkItemStatus.Claimed];

    private async Task<List<OperationsCurrentStep>> OpenStepsAsync(Dictionary<Guid, Guid> rootOf, Guid actor, CancellationToken ct) =>
        (await StepsAsync(rootOf, actor, OpenItemStatuses, ct)).Select(s => s.Step).ToList();

    /// <summary>A task as the grids show it, with the facts only the tasks views need.</summary>
    private sealed record StepFacts(OperationsCurrentStep Step, DateTime CreatedAt, DateTime? CompletedAt, string? CompletedByName,
        string? ActionTaken);

    /// <summary>The work items of the given trees in the given statuses, oldest first, with who holds them and whether the caller may.</summary>
    private async Task<List<StepFacts>> StepsAsync(Dictionary<Guid, Guid> rootOf, Guid actor, IReadOnlyCollection<WorkItemStatus> statuses,
        CancellationToken ct)
    {
        var ids = rootOf.Keys.ToList();
        var wanted = statuses.ToList();
        var items = await (from w in db.WorkItems.AsNoTracking()
                           where ids.Contains(w.WorkflowInstanceId) && wanted.Contains(w.Status)
                           join a in db.ActivityInstances on w.ActivityInstanceId equals a.Id
                           orderby w.CreatedAt
                           join i in db.WorkflowInstances on w.WorkflowInstanceId equals i.Id
                           select new { Item = w, a.Name, a.Phase, a.ActivityNodeKey, a.BusinessStatus, i.PinnedWorkflowVersionId }).ToListAsync(ct);
        if (items.Count == 0) return [];
        var versionIds = items.Select(i => i.PinnedWorkflowVersionId).Distinct().ToList();
        var nodeKeys = items.Select(i => i.ActivityNodeKey).Distinct().ToList();
        var withForm = (await db.ActivityDefinitions.AsNoTracking()
                .Where(d => versionIds.Contains(d.WorkflowVersionId) && nodeKeys.Contains(d.NodeKey))
                .Select(d => new { d.WorkflowVersionId, d.NodeKey, d.ConfigurationJson }).ToListAsync(ct))
            .Where(d => HasForm(d.ConfigurationJson)).Select(d => (d.WorkflowVersionId, d.NodeKey)).ToHashSet();
        var teams = await TeamNamesAsync(items.Select(i => i.Item.AssignedTeamId), ct);
        var myTeam = await MyTeamAsync(actor, ct);

        var groupIds = items.Select(i => i.Item.AssignmentGroupId).Where(g => g != Guid.Empty).Distinct().ToList();
        var groupNames = await db.AssignmentGroups.AsNoTracking().Where(g => groupIds.Contains(g.Id)).ToDictionaryAsync(g => g.Id, g => g.Name, ct);
        var roleNames = roleAssignments is null ? new Dictionary<Guid, string>() : await roleAssignments.NamesAsync(items.Select(i => i.Item.Id).ToList(), ct);
        var myGroups = (await groupRepository.GetGroupIdsForUserAsync(actor, tenant.OrganizationId, ct)).ToHashSet();
        var people = await NamesAsync(items.SelectMany(i => new[] { i.Item.ClaimedByUserId, i.Item.CompletedByUserId }).OfType<Guid>(), ct);
        var now = DateTime.UtcNow;

        var steps = new List<StepFacts>(items.Count);
        foreach (var row in items)
        {
            var item = row.Item;
            var open = item.Status is WorkItemStatus.Pending or WorkItemStatus.Claimed;
            // Only an open task can be taken, so eligibility (which may cost a role lookup) is worked out for those alone.
            var eligible = open && (item.AssignedTeamId is Guid team
                ? team == myTeam
                : item.AssignmentGroupId != Guid.Empty
                    ? myGroups.Contains(item.AssignmentGroupId)
                    : roleAssignments is not null && await roleAssignments.CanAccessAsync(item, actor, ct));
            var step = new OperationsCurrentStep(item.Id, item.WorkflowInstanceId, row.Name, row.Phase, item.Status.ToString(),
                AssignedTo(item, groupNames, roleNames), item.ClaimedByUserId,
                item.ClaimedByUserId is Guid claimer ? people.GetValueOrDefault(claimer) : null,
                item.DueAt, open && item.DueAt < now, item.ClaimedByUserId == actor, eligible,
                item.AssignedTeamId, item.AssignedTeamId is Guid held ? teams.GetValueOrDefault(held) : null,
                withForm.Contains((row.PinnedWorkflowVersionId, row.ActivityNodeKey)), row.BusinessStatus);
            steps.Add(new StepFacts(step, item.CreatedAt, item.CompletedAt,
                item.CompletedByUserId is Guid completer ? people.GetValueOrDefault(completer) : null, item.ActionTaken));
        }
        return steps;
    }

    private static string? AssignedTo(WorkItem item, IReadOnlyDictionary<Guid, string> groups, IReadOnlyDictionary<Guid, string> roles) =>
        item.AssignmentGroupId != Guid.Empty ? groups.GetValueOrDefault(item.AssignmentGroupId) : roles.GetValueOrDefault(item.Id);

    private static bool HasForm(string? configurationJson)
    {
        if (string.IsNullOrWhiteSpace(configurationJson)) return false;
        try
        {
            var config = IntegrationJson.Read<BusinessActivityConfiguration>(configurationJson);
            return config.FormDefinitionId is not null || config.FormSteps.Count > 0;
        }
        catch (System.Text.Json.JsonException) { return false; }
    }

    private static IQueryable<WorkflowInstance> Filter(IQueryable<WorkflowInstance> roots, OperationsInstanceQuery query)
    {
        static string? Code(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();
        if (Code(query.Priority) is { } priority) { var level = priority.ToUpperInvariant(); roots = roots.Where(i => i.Priority == level); }
        if (Code(query.DepartmentCode) is { } department) roots = roots.Where(i => i.DepartmentCode == department);
        if (Code(query.ClusterCode) is { } cluster) roots = roots.Where(i => i.ClusterCode == cluster);
        if (Code(query.CbuCode) is { } cbu) roots = roots.Where(i => i.CbuCode == cbu);
        if (Code(query.BranchCode) is { } branch) roots = roots.Where(i => i.BranchCode == branch);
        if (Code(query.OperationAreaCode) is { } area) roots = roots.Where(i => i.OperationAreaCode == area);
        if (query.StartedFrom is { } from)
        {
            var start = from.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
            roots = roots.Where(i => i.StartedAt >= start);
        }
        if (query.StartedTo is { } to)
        {
            var end = to.AddDays(1).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
            roots = roots.Where(i => i.StartedAt < end);
        }
        return roots;
    }

    private Guid? _myTeam;
    private bool _myTeamRead;

    /// <summary>The caller's field team, read once per request.</summary>
    private async Task<Guid?> MyTeamAsync(Guid actor, CancellationToken ct)
    {
        if (!_myTeamRead)
        {
            _myTeam = roleDirectory is null ? null : await roleDirectory.GetTeamIdForUserAsync(actor, ct);
            _myTeamRead = true;
        }
        return _myTeam;
    }

    private async Task<Dictionary<Guid, string>> TeamNamesAsync(IEnumerable<Guid?> teamIds, CancellationToken ct)
    {
        var ids = teamIds.OfType<Guid>().Distinct().ToList();
        if (ids.Count == 0) return [];
        return (await directory.GetTeamsAsync(ids, ct)).ToDictionary(t => t.Key, t => t.Value.Name);
    }

    private async Task<Dictionary<Guid, string>> NamesAsync(IEnumerable<Guid> userIds, CancellationToken ct)
    {
        var ids = userIds.Distinct().ToList();
        if (ids.Count == 0) return [];
        return (await db.Participants.AsNoTracking().Where(p => ids.Contains(p.UserId))
                .Select(p => new { p.UserId, p.DisplayName }).ToListAsync(ct))
            .GroupBy(p => p.UserId).ToDictionary(g => g.Key, g => g.First().DisplayName);
    }
}
