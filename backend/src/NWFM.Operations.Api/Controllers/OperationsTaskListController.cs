using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using NWFM.Operations.Api.Hosting;
using Workflow.Application.Workspace;

namespace NWFM.Operations.Api.Controllers;

/// <summary>The filters the Tasks page sends. <see cref="WorkflowId"/> narrows to one main workflow.</summary>
public sealed record OperationsTaskFilter(string? Status = null, string? Search = null, bool Mine = false, int Take = 200,
    Guid? WorkflowId = null, string? Priority = null, string? DepartmentCode = null, string? ClusterCode = null,
    string? CbuCode = null, string? BranchCode = null, string? OperationAreaCode = null,
    DateOnly? DueFrom = null, DateOnly? DueTo = null);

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
        Ok(await board.TasksAsync(new OperationsTaskQuery(filter.Status, filter.Search, filter.Mine, filter.Take, filter.WorkflowId,
            filter.Priority, filter.DepartmentCode, filter.ClusterCode, filter.CbuCode, filter.BranchCode, filter.OperationAreaCode,
            filter.DueFrom, filter.DueTo), ActorId, ct));
}
