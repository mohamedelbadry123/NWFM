using System.Text.Json;
using NWFM.Shared.Integration.Workflow;
using Workflow.Application.Integrations;
using Workflow.Domain.Entities;
using Workflow.Domain.Enums;

namespace Workflow.Infrastructure.Services;

internal sealed partial class WorkflowRuntimeEngine
{
    private readonly Dictionary<Guid, PublishedBusinessStatuses> statusBindings = [];

    private PublishedBusinessStatuses? StatusBindings(WorkflowVersion version)
    {
        if (version.PublishedBusinessStatusesJson is null) return null;
        if (!statusBindings.TryGetValue(version.Id, out var snapshot))
        {
            snapshot = JsonSerializer.Deserialize<PublishedBusinessStatuses>(version.PublishedBusinessStatusesJson, IntegrationJson.Options)!;
            if (snapshot.VersionId != version.Id || snapshot.SchemaVersion != 1)
                throw new InvalidOperationException("Invalid pinned business status snapshot.");
            statusBindings.Add(version.Id, snapshot);
        }
        return snapshot;
    }

    private static WorkflowLookupItem Status(PublishedBusinessStatuses snapshot, string level, string code) =>
        snapshot.Catalog[level].Single(status => status.Code == code);

    private async Task ApplyMovementStatusesAsync(WorkflowInstance instance, WorkflowVersion version, WorkflowExecutionToken? token,
        string destination, string edge, Guid occurrence, DateTime now, CancellationToken ct)
    {
        var snapshot = StatusBindings(version);
        if (snapshot is null) return;
        var effect = snapshot.Rules?.Transitions?.GetValueOrDefault(edge);
        var activityCode = effect?.ActivityStatusCode ?? snapshot.Nodes.GetValueOrDefault(destination)?.ActivityStatusCode;
        if (activityCode != null)
            await ApplyActivityStatusAsync(instance, snapshot, token, Status(snapshot, "ActivityStatus", activityCode), destination,
                effect?.ActivityStatusCode != null ? "Transition" : "TaskTypeEntry", edge, occurrence, now, ct);
        if (effect?.TaskTypeStatusCode is string taskCode)
        {
            var cursor = instance;
            while (cursor.ParentActivityInstanceId is Guid ownerId)
            {
                var owner = await _db.ActivityInstances.FindAsync([ownerId], ct) ?? throw new InvalidOperationException("Missing owning activity.");
                if (owner.ActivityType == ActivityType.MainActivity)
                {
                    await SetExecutionStatusAsync(instance, snapshot, owner, Status(snapshot, "TaskTypeStatus", taskCode), destination, "Transition", edge, occurrence, now, ct);
                    break;
                }
                cursor = await _db.WorkflowInstances.FindAsync([owner.WorkflowInstanceId], ct) ?? throw new InvalidOperationException("Missing parent workflow.");
            }
        }
    }

    private async Task InitializeExecutionStatusAsync(WorkflowInstance instance, WorkflowVersion version, ActivityInstance execution, DateTime now, CancellationToken ct)
    {
        var snapshot = StatusBindings(version);
        if (snapshot?.Nodes.GetValueOrDefault(execution.ActivityNodeKey) is not { } defaults) return;
        var task = execution.ActivityType == ActivityType.MainActivity;
        if ((task ? defaults.TaskTypeStatusCode : defaults.StepStatusCode) is string code)
            await SetExecutionStatusAsync(instance, snapshot, execution, Status(snapshot, task ? "TaskTypeStatus" : "StepStatus", code),
                execution.ActivityNodeKey, "Entry", null, execution.Id, now, ct);
    }

    private async Task SetExecutionStatusAsync(WorkflowInstance instance, PublishedBusinessStatuses snapshot, ActivityInstance execution,
        WorkflowLookupItem status, string node, string rule, string? edge, Guid occurrence, DateTime now, CancellationToken ct)
    {
        var previous = execution.BusinessStatus;
        if (previous == status) return;
        execution.SetBusinessStatus(status);
        await AuditStatusAsync(instance, snapshot, WorkflowEventType.BusinessStatusChanged, execution.Id, node, rule, edge,
            occurrence, execution.ActivityType == ActivityType.MainActivity ? "TaskType" : "Step", previous?.Code, status.Code, now, ct);
    }

    private async Task ApplyActivityStatusAsync(WorkflowInstance instance, PublishedBusinessStatuses snapshot, WorkflowExecutionToken? branch,
        WorkflowLookupItem? status, string node, string rule, string? edge, Guid occurrence, DateTime now, CancellationToken ct)
    {
        // Child workflows inherit the enclosing branch even when they run on their own root token.
        var target = instance;
        while (branch is null && target.ParentInstanceId is Guid parentId)
        {
            if (target.ParentActivityInstanceId is Guid ownerId &&
                (await _db.ActivityInstances.FindAsync([ownerId], ct))?.ExecutionTokenId is Guid tokenId)
                branch = await _db.WorkflowExecutionTokens.FindAsync([tokenId], ct) ?? throw new InvalidOperationException("Missing owning branch.");
            target = await _db.WorkflowInstances.FindAsync([parentId], ct) ?? throw new InvalidOperationException("Missing parent workflow.");
        }
        var previous = branch is null ? target.BusinessStatus?.Code : branch.ProposedActivityStatusCode;
        var join = rule == "Join";
        if (!join && (status is null || (branch is null ? target.BusinessStatus == status : previous == status.Code))) return;
        if (status != null)
        {
            if (branch != null) branch.ProposeActivityStatus(status.Code);
            else target.SetBusinessStatus(status);
        }
        var kind = join ? WorkflowEventType.JoinStatusResolved :
            branch is null ? WorkflowEventType.BusinessStatusChanged : WorkflowEventType.BranchStatusProposed;
        await AuditStatusAsync(instance, snapshot, kind, branch?.Id ?? target.Id, node, rule, edge, occurrence, "Activity",
            previous, status?.Code ?? previous, now, ct);
    }

    private async Task ResolveJoinStatusAsync(WorkflowInstance instance, WorkflowVersion version, string node, Guid activation,
        IEnumerable<WorkflowExecutionToken> arrivals, WorkflowExecutionToken? parent, DateTime now, CancellationToken ct)
    {
        var snapshot = StatusBindings(version);
        if (snapshot?.Rules?.Joins?.GetValueOrDefault(node) is not { } rule) return;
        var proposals = arrivals.Select(t => t.ProposedActivityStatusCode).ToHashSet(StringComparer.Ordinal);
        var chosen = rule.Outcomes?.FirstOrDefault(row => proposals.Contains(row.Outcome))?.ActivityStatusCode
            ?? (rule.Otherwise == "Set" ? rule.ActivityStatusCode : null);
        await ApplyActivityStatusAsync(instance, snapshot, parent, chosen == null ? null : Status(snapshot, "ActivityStatus", chosen),
            node, "Join", null, activation, now, ct);
    }

    private async Task AuditStatusAsync(WorkflowInstance instance, PublishedBusinessStatuses snapshot, WorkflowEventType kind, Guid targetId,
        string node, string rule, string? transitionKey, Guid occurrenceId, string level, string? previous, string? current, DateTime now, CancellationToken ct)
    {
        await _events.AppendAsync(instance.OrganizationId, instance.Id, kind, now, node, payloadJson: JsonSerializer.Serialize(new
        {
            versionId = snapshot.VersionId,
            targetId,
            occurrenceId,
            rule,
            transitionKey,
            level,
            previous,
            current
        }), cancellationToken: ct);
    }
}
