using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using NWFM.Shared.Exceptions;
using NWFM.Shared.Integration.Organization;
using NWFM.Shared.Organization;
using NWFM.Shared.Results;
using Workflow.Application.Commands.CancelWorkflowInstance;
using Workflow.Application.Helpers;
using Workflow.Application.Integrations;
using Workflow.Application.Workspace;
using Workflow.Domain.Entities;
using Workflow.Domain.Enums;

namespace Workflow.Infrastructure.Services;

/// <summary>
/// The operations application's own writes: a request's main data, cancelling it, and handing a
/// step to a field team. Each runs under the instance lock with a request-id receipt, like the
/// workspace task actions, so a retried click never applies twice.
/// </summary>
internal sealed partial class WorkflowOperationsBoard
{
    private static readonly WorkflowInstanceStatus[] EditableStatuses =
        [WorkflowInstanceStatus.Pending, WorkflowInstanceStatus.Running, WorkflowInstanceStatus.Suspended];

    private static Error Invalid(string message) => new("Workflow.Workspace.Invalid", message);
    private static readonly Error InstanceNotFound = Invalid("Instance not found.");
    private static readonly Error TaskNotFound = Invalid("Task not found.");

    public async Task<Result<OperationsMainData>> MainDataAsync(Guid instanceId, CancellationToken ct)
    {
        var instance = await db.WorkflowInstances.AsNoTracking().FirstOrDefaultAsync(i => i.Id == instanceId, ct);
        if (instance is null || !WorkflowScopeFilter.Allows(instance, await ScopeAsync(ct))) return Result.Failure<OperationsMainData>(InstanceNotFound);
        OrgUnitName? department = null;
        if (instance.DepartmentCode is { } code)
            department = (await directory.GetUnitNamesAsync(OrgUnitLevels.Department, [code], ct))?.GetValueOrDefault(code);
        return Result.Success(new OperationsMainData(instance.Id, instance.Status.ToString(), instance.CorrelationId, instance.Location,
            instance.DepartmentCode, department?.NameEn, department?.NameAr, instance.Priority, instance.DueAt, instance.Notes,
            instance.Latitude, instance.Longitude, instance.Address,
            instance.ParentInstanceId is null && EditableStatuses.Contains(instance.Status)));
    }

    public Task<Result> UpdateMainDataAsync(Guid instanceId, OperationsMainDataInput input, Guid actor, CancellationToken ct) =>
        WorkflowExecutionLock.RunAsync(db, "instance:" + instanceId, async () =>
        {
            if (input.RequestId == Guid.Empty || actor == Guid.Empty) return Result.Failure(Invalid("A request identifier is required."));
            var instance = await db.WorkflowInstances.FirstOrDefaultAsync(i => i.Id == instanceId, ct);
            var scope = await ScopeAsync(ct);
            if (instance is null || !WorkflowScopeFilter.Allows(instance, scope)) return Result.Failure(InstanceNotFound);
            var replay = await ReceiptAsync(input.RequestId, instanceId, actor, new { instanceId, input }, ct);
            if (replay is not null) return replay;
            if (instance.ParentInstanceId is not null) return Result.Failure(Invalid("Edit the main request; its sub-workflows follow it."));
            if (!EditableStatuses.Contains(instance.Status)) return Result.Failure(Invalid("Only an active request can be edited."));
            if (!instance.Location.IsCoveredBy(scope, instance.DepartmentCode))
                return Result.Failure(Invalid("This request's department or location is outside your organization coverage."));

            var location = input.Location.Normalized();
            var placed = await workspace.CheckLocationAsync(instance.PinnedWorkflowVersionId, location, input.DepartmentCode, ct);
            if (placed.IsFailure) return placed;

            var before = Snapshot(instance);
            var now = DateTime.UtcNow;
            try
            {
                instance.SetMainData(input.Reference, input.Latitude, input.Longitude, input.Address, input.DepartmentCode,
                    input.Priority, input.DueAt, input.Notes, now);
            }
            catch (DomainException e) { return Result.Failure(Invalid(e.Message)); }

            if (location != instance.Location)
            {
                // Children carry their main workflow's location so the whole tree answers to one place.
                var rootOf = await TreeAsync([instance.Id], ct);
                var tree = await db.WorkflowInstances.Where(i => rootOf.Keys.Contains(i.Id)).ToListAsync(ct);
                foreach (var run in tree) run.MoveTo(location, now);
            }

            var request = await db.WorkflowRequests.FirstOrDefaultAsync(r => r.WorkflowInstanceId == instance.Id, ct);
            request?.SyncCorrelation(instance.CorrelationId, now);

            var after = Snapshot(instance);
            var changed = after.Where(p => !Equals(before.GetValueOrDefault(p.Key), p.Value))
                .ToDictionary(p => p.Key, p => new { from = before.GetValueOrDefault(p.Key), to = p.Value });
            db.WorkflowEvents.Add(WorkflowEvent.Append(instance.OrganizationId, instance.Id, WorkflowEventType.InstanceUpdated, now,
                actorUserId: actor, payloadJson: JsonSerializer.Serialize(new { changed, input.RequestId })));
            db.WorkspaceActions.Add(WorkflowWorkspaceAction.Create(tenant.OrganizationId, input.RequestId, instanceId, actor, actor,
                Fingerprint(new { instanceId, input }, actor)));
            await db.SaveChangesAsync(ct);
            return Result.Success();
        }, ct);

    public Task<Result> CancelAsync(Guid instanceId, Guid requestId, string reason, Guid actor, CancellationToken ct) =>
        WorkflowExecutionLock.RunAsync(db, "instance:" + instanceId, async () =>
        {
            if (requestId == Guid.Empty || actor == Guid.Empty) return Result.Failure(Invalid("A request identifier is required."));
            if (string.IsNullOrWhiteSpace(reason)) return Result.Failure(Invalid("Give a reason for cancelling the request."));
            if (reason.Length > 1000) return Result.Failure(Invalid("The reason cannot exceed 1000 characters."));
            var instance = await db.WorkflowInstances.AsNoTracking().FirstOrDefaultAsync(i => i.Id == instanceId, ct);
            var scope = await ScopeAsync(ct);
            if (instance is null || !WorkflowScopeFilter.Allows(instance, scope)) return Result.Failure(InstanceNotFound);
            var replay = await ReceiptAsync(requestId, instanceId, actor, new { instanceId, cancel = reason }, ct);
            if (replay is not null) return replay;
            if (instance.ParentInstanceId is not null) return Result.Failure(Invalid("Cancel the main request; its sub-workflows follow it."));
            if (!instance.Location.IsCoveredBy(scope, instance.DepartmentCode))
                return Result.Failure(Invalid("This request's department or location is outside your organization coverage."));

            // Children first, so nothing is left running under a cancelled parent.
            var rootOf = await TreeAsync([instance.Id], ct);
            var tree = await db.WorkflowInstances.AsNoTracking().Where(i => rootOf.Keys.Contains(i.Id))
                .Select(i => new { i.Id, i.Status, i.ParentInstanceId }).ToListAsync(ct);
            int Depth(Guid id) { var depth = 0; for (var at = tree.First(t => t.Id == id); at.ParentInstanceId is Guid p; at = tree.First(t => t.Id == p)) depth++; return depth; }
            foreach (var run in tree.Where(t => t.Status is WorkflowInstanceStatus.Running or WorkflowInstanceStatus.Suspended).OrderByDescending(t => Depth(t.Id)))
            {
                var cancelled = await sender.Send(new CancelWorkflowInstanceCommand(run.Id, tenant.OrganizationId, actor, reason.Trim()), ct);
                if (cancelled.IsFailure && run.Id == instanceId) return Result.Failure(cancelled.Error);
            }
            db.WorkspaceActions.Add(WorkflowWorkspaceAction.Create(tenant.OrganizationId, requestId, instanceId, actor, actor,
                Fingerprint(new { instanceId, cancel = reason }, actor)));
            await db.SaveChangesAsync(ct);
            return Result.Success();
        }, ct);

    public async Task<Result<IReadOnlyList<OperationsEligibleTeam>>> EligibleTeamsAsync(Guid workItemId, CancellationToken ct)
    {
        var context = await OpenItemAsync(workItemId, tracked: false, ct);
        if (context.IsFailure) return Result.Failure<IReadOnlyList<OperationsEligibleTeam>>(context.Error);
        var (_, instance, config) = context.Value;
        var callerScope = await ScopeAsync(ct);
        var teams = (await directory.GetActiveTeamsAsync(ct))
            .Where(t => instance.Location.IsCoveredBy(t.Scope, config.DepartmentCode, config.FieldActivityCode) && callerScope.Overlaps(t.Scope))
            .ToList();
        var ids = teams.Select(t => t.Team.Id).ToList();
        var load = await db.WorkItems.AsNoTracking()
            .Where(w => w.AssignedTeamId != null && ids.Contains(w.AssignedTeamId.Value)
                && (w.Status == WorkItemStatus.Pending || w.Status == WorkItemStatus.Claimed))
            .GroupBy(w => w.AssignedTeamId!.Value).Select(g => new { g.Key, Count = g.Count() }).ToDictionaryAsync(g => g.Key, g => g.Count, ct);
        return Result.Success<IReadOnlyList<OperationsEligibleTeam>>(teams
            .Select(t => new OperationsEligibleTeam(t.Team.Id, t.Team.Name, t.Team.Mobile, load.GetValueOrDefault(t.Team.Id)))
            .OrderBy(t => t.OpenTasks).ThenBy(t => t.Name).ToList());
    }

    public async Task<Result> AssignTeamAsync(Guid workItemId, Guid requestId, Guid teamId, string? comment, Guid actor, CancellationToken ct)
    {
        var instanceId = await db.WorkItems.Where(w => w.Id == workItemId).Select(w => (Guid?)w.WorkflowInstanceId).FirstOrDefaultAsync(ct);
        if (instanceId is null) return Result.Failure(TaskNotFound);
        return await WorkflowExecutionLock.RunAsync(db, "instance:" + instanceId, async () =>
        {
            if (requestId == Guid.Empty || actor == Guid.Empty) return Result.Failure(Invalid("A request identifier is required."));
            if (comment?.Length > 4000) return Result.Failure(Invalid("Comments cannot exceed 4000 characters."));
            var replay = await ReceiptAsync(requestId, workItemId, actor, new { workItemId, teamId, comment }, ct);
            if (replay is not null) return replay;
            var eligible = await EligibleTeamsAsync(workItemId, ct);
            if (eligible.IsFailure) return Result.Failure(eligible.Error);
            var team = eligible.Value.FirstOrDefault(t => t.Id == teamId);
            if (team is null) return Result.Failure(Invalid("Select a team whose territory covers this request and step."));
            var context = await OpenItemAsync(workItemId, tracked: true, ct);
            if (context.IsFailure) return Result.Failure(context.Error);
            var (item, instance, _) = context.Value;

            var now = DateTime.UtcNow;
            await EnsureTeamParticipantsAsync(teamId, now, ct);
            item.AssignToTeam(teamId, now);
            db.WorkflowEvents.Add(WorkflowEvent.Append(instance.OrganizationId, instance.Id, WorkflowEventType.WorkItemAssignedToTeam, now,
                await NodeKeyAsync(item, ct), actor,
                JsonSerializer.Serialize(new { workItemId, teamId, teamName = team.Name, comment = string.IsNullOrWhiteSpace(comment) ? null : comment.Trim(), requestId })));
            await SyncClaimAsync(item, now, ct);
            db.WorkspaceActions.Add(WorkflowWorkspaceAction.Create(tenant.OrganizationId, requestId, workItemId, actor, actor,
                Fingerprint(new { workItemId, teamId, comment }, actor)));
            await db.SaveChangesAsync(ct);
            return Result.Success();
        }, ct);
    }

    public async Task<Result> ClearTeamAsync(Guid workItemId, Guid requestId, Guid actor, CancellationToken ct)
    {
        var instanceId = await db.WorkItems.Where(w => w.Id == workItemId).Select(w => (Guid?)w.WorkflowInstanceId).FirstOrDefaultAsync(ct);
        if (instanceId is null) return Result.Failure(TaskNotFound);
        return await WorkflowExecutionLock.RunAsync(db, "instance:" + instanceId, async () =>
        {
            if (requestId == Guid.Empty || actor == Guid.Empty) return Result.Failure(Invalid("A request identifier is required."));
            var replay = await ReceiptAsync(requestId, workItemId, actor, new { workItemId, clearTeam = true }, ct);
            if (replay is not null) return replay;
            var context = await OpenItemAsync(workItemId, tracked: true, ct);
            if (context.IsFailure) return Result.Failure(context.Error);
            var (item, instance, _) = context.Value;
            if (item.AssignedTeamId is not Guid teamId) return Result.Failure(Invalid("This task is not held by a team."));
            if (!(await ScopeAsync(ct)).Overlaps((await directory.GetActiveTeamsAsync(ct)).FirstOrDefault(t => t.Team.Id == teamId)?.Scope ?? OrgScopeSet.Unrestricted()))
                return Result.Failure(Invalid("This team is outside your organization coverage."));

            var now = DateTime.UtcNow;
            item.ClearTeam(now);
            db.WorkflowEvents.Add(WorkflowEvent.Append(instance.OrganizationId, instance.Id, WorkflowEventType.WorkItemTeamCleared, now,
                await NodeKeyAsync(item, ct), actor, JsonSerializer.Serialize(new { workItemId, teamId, requestId })));
            await SyncClaimAsync(item, now, ct);
            db.WorkspaceActions.Add(WorkflowWorkspaceAction.Create(tenant.OrganizationId, requestId, workItemId, actor, actor,
                Fingerprint(new { workItemId, clearTeam = true }, actor)));
            await db.SaveChangesAsync(ct);
            return Result.Success();
        }, ct);
    }

    public async Task<Result<IReadOnlyList<OperationsEligibleTeam>>> EligibleTeamsForAsync(IReadOnlyList<Guid> workItemIds, CancellationToken ct)
    {
        var ids = workItemIds.Distinct().ToList();
        var size = BulkSize(ids.Count);
        if (size is not null) return Result.Failure<IReadOnlyList<OperationsEligibleTeam>>(size);
        var lists = new List<IReadOnlyList<OperationsEligibleTeam>>(ids.Count);
        foreach (var id in ids)
        {
            var teams = await EligibleTeamsAsync(id, ct);
            if (teams.IsFailure) return teams;
            lists.Add(teams.Value);
            if (teams.Value.Count == 0) break;
        }
        return Result.Success(CommonTeams(lists));
    }

    /// <summary>The teams present in every list, in the first list's order (fewest open tasks first).</summary>
    internal static IReadOnlyList<OperationsEligibleTeam> CommonTeams(IReadOnlyList<IReadOnlyList<OperationsEligibleTeam>> lists)
    {
        if (lists.Count == 0) return [];
        var common = lists[0].Select(t => t.Id).ToHashSet();
        foreach (var list in lists.Skip(1)) common.IntersectWith(list.Select(t => t.Id));
        return lists[0].Where(t => common.Contains(t.Id)).ToList();
    }

    public Task<Result<IReadOnlyList<OperationsBulkResult>>> AssignTeamBulkAsync(IReadOnlyList<OperationsBulkItem> items, Guid teamId,
        string? comment, Guid actor, CancellationToken ct) =>
        BulkAsync(items, item => AssignTeamAsync(item.WorkItemId, item.RequestId, teamId, comment, actor, ct), ct);

    public Task<Result<IReadOnlyList<OperationsBulkResult>>> ClearTeamBulkAsync(IReadOnlyList<OperationsBulkItem> items, Guid actor, CancellationToken ct) =>
        BulkAsync(items, item => ClearTeamAsync(item.WorkItemId, item.RequestId, actor, ct), ct);

    private static Error? BulkSize(int count) =>
        count == 0 ? Invalid("Select at least one task.")
        : count > IWorkflowOperationsBoard.MaxBulkTasks ? Invalid($"Select at most {IWorkflowOperationsBoard.MaxBulkTasks} tasks at a time.")
        : null;

    /// <summary>
    /// Runs one single-task action per distinct task, in order. Each keeps its own lock, receipt and history entry,
    /// so a retried batch replays what already applied, and a task that fails is reported without stopping the rest.
    /// </summary>
    private async Task<Result<IReadOnlyList<OperationsBulkResult>>> BulkAsync(IReadOnlyList<OperationsBulkItem> items,
        Func<OperationsBulkItem, Task<Result>> action, CancellationToken ct)
    {
        var distinct = items.DistinctBy(i => i.WorkItemId).ToList();
        var size = BulkSize(distinct.Count);
        if (size is not null) return Result.Failure<IReadOnlyList<OperationsBulkResult>>(size);
        var results = new List<OperationsBulkResult>(distinct.Count);
        foreach (var item in distinct)
        {
            ct.ThrowIfCancellationRequested();
            string? error;
            try
            {
                var result = await action(item);
                error = result.IsSuccess ? null : result.Error.Message;
            }
            catch (Exception e) when (e is InvalidOperationException or DomainException)
            {
                error = e.Message;
            }
            catch (Exception e) when (e is DbUpdateException || WorkflowExecutionLock.IsTransient(db, e))
            {
                error = "This task changed while it was being updated. Retry it.";
            }
            // Nothing a failed task left tracked may ride along with the next task's save.
            if (error is not null) db.ChangeTracker.Clear();
            results.Add(new OperationsBulkResult(item.WorkItemId, error is null, error));
        }
        return Result.Success<IReadOnlyList<OperationsBulkResult>>(results);
    }

    public async Task<Result<OperationsFormTarget>> FormTargetAsync(Guid workItemId, Guid actor, CancellationToken ct)
    {
        var context = await OpenItemAsync(workItemId, tracked: false, ct);
        if (context.IsFailure) return Result.Failure<OperationsFormTarget>(context.Error);
        var (item, instance, config) = context.Value;
        if (!instance.Location.IsCoveredBy(await ScopeAsync(ct), config.DepartmentCode, config.FieldActivityCode))
            return Result.Failure<OperationsFormTarget>(TaskNotFound);
        var eligible = await WorkItemEligibility.CheckAsync(item, actor,
            (groupId, token) => groupRepository.IsUserMemberOfGroupAsync(groupId, actor, tenant.OrganizationId, token),
            roleAssignments, roleDirectory, ct);
        if (eligible.IsFailure) return Result.Failure<OperationsFormTarget>(eligible.Error);
        if (item.ClaimedByUserId is Guid holder && holder != actor)
            return Result.Failure<OperationsFormTarget>(Invalid("Another user holds this task."));
        if (config.FormSteps.Count > 0)
        {
            var progress = ActivityFormProgress.Read(item.FormProgressJson, config.FormSteps, item.Id);
            var step = config.FormSteps.FirstOrDefault(s => s.Id == progress.ActiveStepId);
            if (step is null || progress.ExitNodeKey is not null)
                return Result.Failure<OperationsFormTarget>(Invalid("This form is no longer active. Refresh the task."));
            return Result.Success(new OperationsFormTarget(instance.Id, step.FormId, step.VersionNo, item.Id + ":" + progress.VisitId));
        }
        if (config.FormDefinitionId is Guid formId && config.FormVersionNo is int version and > 0)
            return Result.Success(new OperationsFormTarget(instance.Id, formId, version, item.Id.ToString()));
        return Result.Failure<OperationsFormTarget>(Invalid("This task has no form to fill."));
    }

    /// <summary>An open work item in the caller's coverage, with its instance and its step's configuration.</summary>
    private async Task<Result<(WorkItem Item, WorkflowInstance Instance, BusinessActivityConfiguration Config)>> OpenItemAsync(
        Guid workItemId, bool tracked, CancellationToken ct)
    {
        var items = tracked ? db.WorkItems : db.WorkItems.AsNoTracking();
        var item = await items.FirstOrDefaultAsync(w => w.Id == workItemId, ct);
        if (item is null) return Result.Failure<(WorkItem, WorkflowInstance, BusinessActivityConfiguration)>(TaskNotFound);
        var instance = await db.WorkflowInstances.AsNoTracking().FirstOrDefaultAsync(i => i.Id == item.WorkflowInstanceId, ct);
        if (instance is null || !WorkflowScopeFilter.Allows(instance, await ScopeAsync(ct)))
            return Result.Failure<(WorkItem, WorkflowInstance, BusinessActivityConfiguration)>(TaskNotFound);
        if (item.Status is not (WorkItemStatus.Pending or WorkItemStatus.Claimed))
            return Result.Failure<(WorkItem, WorkflowInstance, BusinessActivityConfiguration)>(Invalid("This task is already finished."));
        var nodeKey = await NodeKeyAsync(item, ct);
        var configJson = await db.ActivityDefinitions.AsNoTracking()
            .Where(d => d.WorkflowVersionId == instance.PinnedWorkflowVersionId && d.NodeKey == nodeKey)
            .Select(d => d.ConfigurationJson).FirstOrDefaultAsync(ct);
        var config = IntegrationJson.Read<BusinessActivityConfiguration>(configJson ?? "{}");
        return Result.Success((item, instance, config));
    }

    private Task<string?> NodeKeyAsync(WorkItem item, CancellationToken ct) =>
        db.ActivityInstances.AsNoTracking().Where(a => a.Id == item.ActivityInstanceId).Select(a => (string?)a.ActivityNodeKey).FirstOrDefaultAsync(ct);

    /// <summary>Claiming needs an active workflow participant, so every account of the team becomes one.</summary>
    private async Task EnsureTeamParticipantsAsync(Guid teamId, DateTime now, CancellationToken ct)
    {
        if (roleDirectory is null) return;
        var members = await roleDirectory.GetTeamMembersAsync(teamId, ct);
        var ids = members.Select(m => m.UserId).ToList();
        var existing = await db.Participants.Where(p => ids.Contains(p.UserId)).ToListAsync(ct);
        foreach (var member in members)
        {
            var participant = existing.FirstOrDefault(p => p.UserId == member.UserId);
            if (participant is null)
                db.Participants.Add(WorkflowParticipant.Create(tenant.OrganizationId, member.UserId, member.Name, member.Name, now));
        }
    }

    private async Task SyncClaimAsync(WorkItem item, DateTime now, CancellationToken ct)
    {
        var request = await db.WorkflowRequests.FirstOrDefaultAsync(r => r.WorkflowInstanceId == item.WorkflowInstanceId, ct);
        request?.SyncClaim(null, now);
    }

    /// <summary>A repeat of an already applied request succeeds; a different action under the same id is refused.</summary>
    private async Task<Result?> ReceiptAsync(Guid requestId, Guid subjectId, Guid actor, object action, CancellationToken ct)
    {
        var receipt = await db.WorkspaceActions.AsNoTracking().FirstOrDefaultAsync(r => r.RequestId == requestId, ct);
        if (receipt is null) return null;
        return receipt.Fingerprint == Fingerprint(action, actor) && receipt.WorkItemId == subjectId
            ? Result.Success()
            : Result.Failure(Invalid("This request identifier was already used for a different action."));
    }

    private static string Fingerprint(object action, Guid actor) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(new { action, actor }))));

    private static Dictionary<string, object?> Snapshot(WorkflowInstance i) => new()
    {
        ["reference"] = i.CorrelationId,
        ["clusterCode"] = i.ClusterCode,
        ["cbuCode"] = i.CbuCode,
        ["branchCode"] = i.BranchCode,
        ["operationAreaCode"] = i.OperationAreaCode,
        ["departmentCode"] = i.DepartmentCode,
        ["priority"] = i.Priority,
        ["dueAt"] = i.DueAt,
        ["notes"] = i.Notes,
        ["latitude"] = i.Latitude,
        ["longitude"] = i.Longitude,
        ["address"] = i.Address,
    };
}
