using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using NWFM.Operations.Api.Hosting;
using Workflow.Application.Workspace;

namespace NWFM.Operations.Api.Controllers;

/// <summary>The filters the Tasks page sends. <see cref="WorkflowId"/> narrows to one main workflow.</summary>
public sealed record OperationsTaskFilter(string? Status = null, string? Search = null, bool Mine = false, int Take = 200,
    Guid? WorkflowId = null, string? Priority = null, string? DepartmentCode = null, string? ClusterCode = null,
    string? CbuCode = null, string? BranchCode = null, string? OperationAreaCode = null,
    DateOnly? DueFrom = null, DateOnly? DueTo = null, string? ActivityTypeCode = null)
{
    public OperationsTaskQuery ToQuery() => new(Status, Search, Mine, Take, WorkflowId, Priority, DepartmentCode, ClusterCode, CbuCode,
        BranchCode, OperationAreaCode, DueFrom, DueTo, ActivityTypeCode);
}

/// <summary>
/// The Tasks page: every task (work item) across the requests in the operator's coverage, each with the field
/// activity it belongs to. Reading needs the same access as following requests; acting stays on
/// <see cref="OperationsTasksController"/>, which requires the claim permission.
/// </summary>
[ApiController]
[Route("api/operations/tasks")]
[Authorize(Policy = OperationsPolicies.Operators)]
public sealed class OperationsTaskListController(IWorkflowOperationsBoard board) : OperationsControllerBase
{
    [HttpGet]
    [ProducesResponseType(typeof(IReadOnlyList<OperationsTaskRow>), StatusCodes.Status200OK)]
    public async Task<IActionResult> List([FromQuery] OperationsTaskFilter filter, CancellationToken ct = default) =>
        Ok(await board.TasksAsync(filter.ToQuery(), ActorId, ct));

    /// <summary>How many tasks each filter matches (a saved tab's badge), capped at the grid's row limit.</summary>
    [HttpPost("counts")]
    [ProducesResponseType(typeof(IReadOnlyList<int>), StatusCodes.Status200OK)]
    public async Task<IActionResult> Counts([FromBody] IReadOnlyList<OperationsTaskFilter> filters, CancellationToken ct = default) =>
        filters.Count > OperationsCounts.MaxFilters
            ? BadRequest(OperationsCounts.TooMany)
            : Ok(await board.TaskCountsAsync(filters.Select(f => f.ToQuery()).ToList(), ActorId, ct));
}

/// <summary>Limits of the count endpoints: one filter per tab, the built-in one and every saved tab.</summary>
internal static class OperationsCounts
{
    public const int MaxFilters = 21;
    public static readonly NWFM.Shared.Results.Error TooMany = new("Operations.Counts.TooMany", "Too many filters in one request.");
}
