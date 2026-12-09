using NWFM.Shared.Integration.Workflow;
using Workflow.Application.Workspace;

namespace NWFM.Operations.Api.Controllers;

/// <summary>
/// The business-status filters of the Field activities grid (Activity status) and the Tasks page (Step status),
/// applied in this host. The board is asked for its full row limit with every other filter, only the rows whose
/// status, as the workflow last set it, has the code are kept, and then the grid's own limit applies. A status
/// filter therefore looks through the newest (field activities) or most urgent (tasks) rows the board returns,
/// as the board's own due-date and "mine" filters do.
/// </summary>
internal static class OperationsStatusFilter
{
    /// <summary>The operations board's own row limit.</summary>
    public const int BoardRows = 500;

    public static string? Code(string? code) => string.IsNullOrWhiteSpace(code) ? null : code.Trim();

    public static bool Matches(WorkflowLookupItem? status, string code) =>
        string.Equals(status?.Code, code, StringComparison.Ordinal);

    public static async Task<IReadOnlyList<OperationsInstanceRow>> InstancesAsync(IWorkflowOperationsBoard board, Guid? workflowId,
        OperationsInstanceFilter filter, Guid actor, CancellationToken ct)
    {
        if (Code(filter.BusinessStatusCode) is not { } code) return await board.InstancesAsync(workflowId, filter.ToQuery(), actor, ct);
        var rows = await board.InstancesAsync(workflowId, filter.ToQuery() with { Take = BoardRows }, actor, ct);
        return rows.Where(r => Matches(r.BusinessStatus, code)).Take(Math.Clamp(filter.Take, 1, BoardRows)).ToList();
    }

    /// <summary>Filters without a status keep the board's batched count; each status filter counts its matching rows.</summary>
    public static async Task<IReadOnlyList<int>> InstanceCountsAsync(IWorkflowOperationsBoard board,
        IReadOnlyList<OperationsInstanceFilter> filters, Guid actor, CancellationToken ct)
    {
        var plain = filters.Where(f => Code(f.BusinessStatusCode) is null).ToList();
        var plainCounts = plain.Count == 0 ? []
            : await board.InstanceCountsAsync(plain.Select(f => (f.WorkflowId, f.ToQuery())).ToList(), actor, ct);
        var counts = new List<int>(filters.Count);
        var next = 0;
        foreach (var filter in filters)
            counts.Add(Code(filter.BusinessStatusCode) is null
                ? plainCounts[next++]
                : (await InstancesAsync(board, filter.WorkflowId, filter with { Take = BoardRows }, actor, ct)).Count);
        return counts;
    }

    public static async Task<IReadOnlyList<OperationsTaskRow>> TasksAsync(IWorkflowOperationsBoard board, OperationsTaskFilter filter,
        Guid actor, CancellationToken ct)
    {
        if (Code(filter.BusinessStatusCode) is not { } code) return await board.TasksAsync(filter.ToQuery(), actor, ct);
        var rows = await board.TasksAsync(filter.ToQuery() with { Take = BoardRows }, actor, ct);
        return rows.Where(r => Matches(r.BusinessStatus, code)).Take(Math.Clamp(filter.Take, 1, BoardRows)).ToList();
    }

    /// <summary>Filters without a status keep the board's batched count; each status filter counts its matching rows.</summary>
    public static async Task<IReadOnlyList<int>> TaskCountsAsync(IWorkflowOperationsBoard board,
        IReadOnlyList<OperationsTaskFilter> filters, Guid actor, CancellationToken ct)
    {
        var plain = filters.Where(f => Code(f.BusinessStatusCode) is null).ToList();
        var plainCounts = plain.Count == 0 ? [] : await board.TaskCountsAsync(plain.Select(f => f.ToQuery()).ToList(), actor, ct);
        var counts = new List<int>(filters.Count);
        var next = 0;
        foreach (var filter in filters)
            counts.Add(Code(filter.BusinessStatusCode) is null
                ? plainCounts[next++]
                : (await TasksAsync(board, filter with { Take = BoardRows }, actor, ct)).Count);
        return counts;
    }
}
