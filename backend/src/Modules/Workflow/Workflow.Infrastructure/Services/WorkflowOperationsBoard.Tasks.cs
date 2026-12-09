using Microsoft.EntityFrameworkCore;
using NWFM.Shared.Results;
using Workflow.Application.Workspace;
using Workflow.Domain.Entities;
using Workflow.Domain.Enums;

namespace Workflow.Infrastructure.Services;

/// <summary>
/// The tasks views of the operations application: work items across every request in coverage, and every task
/// of one field activity (a root request and its sub-workflows).
/// </summary>
internal sealed partial class WorkflowOperationsBoard
{
    private static readonly WorkItemStatus[] CompletedItemStatuses = [WorkItemStatus.Completed];
    private static readonly WorkItemStatus[] AllItemStatuses =
        [WorkItemStatus.Pending, WorkItemStatus.Claimed, WorkItemStatus.Completed, WorkItemStatus.Cancelled];

    public async Task<IReadOnlyList<OperationsTaskRow>> TasksAsync(OperationsTaskQuery query, Guid actor, CancellationToken ct)
    {
        var status = (query.Status ?? "open").ToLowerInvariant();
        var statuses = status switch
        {
            "completed" => CompletedItemStatuses,
            "all" => AllItemStatuses,
            _ => OpenItemStatuses,
        };

        var roots = (await VisibleAsync(ct)).Where(i => i.ParentInstanceId == null);
        // A finished request has no open task, so the open view only needs the running ones.
        if (statuses == OpenItemStatuses) roots = roots.Where(i => ActiveStatuses.Contains(i.Status));
        roots = Filter(roots, new OperationsInstanceQuery(Priority: query.Priority, DepartmentCode: query.DepartmentCode,
            ClusterCode: query.ClusterCode, CbuCode: query.CbuCode, BranchCode: query.BranchCode, OperationAreaCode: query.OperationAreaCode));
        roots = await NarrowAsync(roots, query.DefinitionId, query.ActivityTypeCode, ct);
        if (!string.IsNullOrWhiteSpace(query.Search))
        {
            var search = query.Search.Trim();
            roots = roots.Where(i => i.CorrelationId != null && i.CorrelationId.Contains(search));
        }

        var rootRows = await roots.OrderByDescending(i => i.StartedAt).Take(MaxRows).ToListAsync(ct);
        if (rootRows.Count == 0) return [];

        var rows = await RowsAsync(rootRows, actor, statuses, ct);
        if (query.DueFrom is { } from)
        {
            var start = from.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
            rows = rows.Where(r => r.DueAt >= start).ToList();
        }
        if (query.DueTo is { } to)
        {
            var end = to.AddDays(1).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
            rows = rows.Where(r => r.DueAt < end).ToList();
        }
        if (query.OnlyMine)
            rows = rows.Where(r => r.ClaimedByMe || r.Eligible && r.Status == nameof(WorkItemStatus.Pending)).ToList();

        return Urgent(rows).Take(Math.Clamp(query.Take, 1, MaxRows)).ToList();
    }

    public async Task<IReadOnlyList<int>> TaskCountsAsync(IReadOnlyList<OperationsTaskQuery> queries, Guid actor, CancellationToken ct)
    {
        var counts = new List<int>(queries.Count);
        foreach (var query in queries)
            counts.Add((await TasksAsync(query with { Take = MaxRows }, actor, ct)).Count);
        return counts;
    }

    public async Task<Result<IReadOnlyList<OperationsTaskRow>>> FieldActivityTasksAsync(Guid instanceId, Guid actor, CancellationToken ct)
    {
        if (!await CanViewAsync(instanceId, ct))
            return Result.Failure<IReadOnlyList<OperationsTaskRow>>(new Error("Workflow.Workspace.Invalid", "Instance not found."));

        // A sub-workflow's id opens the field activity it belongs to: walk up to the root request.
        var root = await db.WorkflowInstances.AsNoTracking().FirstAsync(i => i.Id == instanceId, ct);
        for (var depth = 0; root.ParentInstanceId is Guid parentId && depth < MaxDepth; depth++)
            root = await db.WorkflowInstances.AsNoTracking().FirstAsync(i => i.Id == parentId, ct);

        var rows = await RowsAsync([root], actor, AllItemStatuses, ct);
        return Result.Success<IReadOnlyList<OperationsTaskRow>>(Urgent(rows).ToList());
    }

    /// <summary>The tasks of the given root requests, each with the request it belongs to and the execution that holds it.</summary>
    private async Task<List<OperationsTaskRow>> RowsAsync(IReadOnlyList<WorkflowInstance> rootRows, Guid actor,
        IReadOnlyCollection<WorkItemStatus> statuses, CancellationToken ct)
    {
        var rootOf = await TreeAsync(rootRows.Select(r => r.Id), ct);
        var steps = await StepsAsync(rootOf, actor, statuses, ct);
        if (steps.Count == 0) return [];

        var ids = rootOf.Keys.ToList();
        var definitions = (await (from i in db.WorkflowInstances.AsNoTracking()
                                  where ids.Contains(i.Id)
                                  join v in db.WorkflowVersions on i.PinnedWorkflowVersionId equals v.Id
                                  join d in db.WorkflowDefinitions on v.WorkflowDefinitionId equals d.Id
                                  select new { i.Id, DefinitionId = d.Id, d.Name }).ToListAsync(ct))
            .ToDictionary(x => x.Id);
        var roots = rootRows.ToDictionary(r => r.Id);
        var types = await ActivityTypesAsync(rootRows.Select(r => r.PinnedWorkflowVersionId).Distinct().ToList(), ct);

        return steps.Select(facts =>
        {
            var step = facts.Step;
            var root = roots[rootOf[step.InstanceId]];
            var main = definitions.GetValueOrDefault(root.Id);
            var execution = step.InstanceId == root.Id ? null : definitions.GetValueOrDefault(step.InstanceId)?.Name;
            return new OperationsTaskRow(step.WorkItemId, step.InstanceId, root.Id, main?.DefinitionId ?? Guid.Empty, main?.Name ?? string.Empty,
                execution, root.CorrelationId, root.Status.ToString(), root.Priority, root.DepartmentCode, root.Location,
                step.StepName, step.Phase, step.Status, step.AssignedGroup, step.ClaimedByUserId, step.ClaimedByName,
                step.AssignedTeamId, step.AssignedTeamName, step.DueAt, step.Overdue, step.ClaimedByMe, step.Eligible, step.HasForm,
                facts.CreatedAt, facts.CompletedAt, facts.CompletedByName, facts.ActionTaken,
                types.GetValueOrDefault(root.PinnedWorkflowVersionId), step.BusinessStatus, root.BusinessStatus);
        }).ToList();
    }

    /// <summary>Open tasks first, overdue before the rest, then by due date and newest.</summary>
    private static IEnumerable<OperationsTaskRow> Urgent(IEnumerable<OperationsTaskRow> rows) => rows
        .OrderBy(r => r.Status is nameof(WorkItemStatus.Pending) or nameof(WorkItemStatus.Claimed) ? 0 : 1)
        .ThenByDescending(r => r.Overdue)
        .ThenBy(r => r.DueAt ?? DateTime.MaxValue)
        .ThenByDescending(r => r.CreatedAt);
}
