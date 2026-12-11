using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using NWFM.Operations.Api.Hosting;
using NWFM.Shared.Abstractions;
using NWFM.Shared.Constants;
using Workflow.Application.Workspace;

namespace NWFM.Operations.Api.Controllers;

/// <summary>
/// The filters the Tasks page sends. <see cref="WorkflowId"/> narrows to one main workflow;
/// <see cref="BusinessStatusCode"/> keeps the tasks whose step the workflow last set to that Step status
/// (applied in this host, see <see cref="OperationsStatusFilter"/>).
/// </summary>
public sealed record OperationsTaskFilter(string? Status = null, string? Search = null, bool Mine = false, int Take = 200,
    Guid? WorkflowId = null, string? Priority = null, string? DepartmentCode = null, string? ClusterCode = null,
    string? CbuCode = null, string? BranchCode = null, string? OperationAreaCode = null,
    DateOnly? DueFrom = null, DateOnly? DueTo = null, string? ActivityTypeCode = null, string? BusinessStatusCode = null)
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
        Ok(await OperationsStatusFilter.TasksAsync(board, filter, ActorId, ct));

    /// <summary>How many tasks each filter matches (a saved tab's badge), capped at the grid's row limit.</summary>
    [HttpPost("counts")]
    [ProducesResponseType(typeof(IReadOnlyList<int>), StatusCodes.Status200OK)]
    public async Task<IActionResult> Counts([FromBody] IReadOnlyList<OperationsTaskFilter> filters, CancellationToken ct = default) =>
        filters.Count > OperationsCounts.MaxFilters
            ? BadRequest(OperationsCounts.TooMany)
            : Ok(await OperationsStatusFilter.TaskCountsAsync(board, filters, ActorId, ct));

    /// <summary>
    /// The More Info of the Task Type the task's step runs in: its sections and fields as the published workflow
    /// lays them out, read live for the caller. The workflow reader checks ViewInstances and coverage; a task
    /// outside a Task Type, out of coverage or unknown reads as not found, so none is disclosed.
    /// </summary>
    [HttpGet("{workItemId:guid}/more-info")]
    [ProducesResponseType(typeof(TaskTypeMoreInfoDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> MoreInfo(Guid workItemId, [FromServices] IWorkItemMoreInfo moreInfo,
        [FromServices] ICurrentTenant tenant, CancellationToken ct)
    {
        var result = await moreInfo.ReadTaskTypeForWorkItemAsync(tenant.OrganizationId, workItemId, ActorId, ct);
        return result.IsSuccess ? Ok(result.Value) : MoreInfoFailure(result.Error);
    }

    /// <summary>
    /// The task's own step and form, for the grid's Fill form and Preview form: the row names the task, so parallel
    /// Task Types or several forms never pick another one. Whether the caller may fill it follows the same rules as the
    /// field activity reads (claim permission, holder, team); unknown or out-of-coverage tasks read as not found.
    /// </summary>
    [HttpGet("{workItemId:guid}/form")]
    [ProducesResponseType(typeof(ActivityStepDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> Form(Guid workItemId, [FromServices] IWorkflowActivityDetails details,
        [FromServices] IAuthorizationService authorization, CancellationToken ct)
    {
        var access = new ActivityDetailAccess(
            (await authorization.AuthorizeAsync(User, NwfmPolicies.ClaimTasks)).Succeeded,
            (await authorization.AuthorizeAsync(User, NwfmPolicies.ManageInstances)).Succeeded);
        var result = await details.TaskAsync(workItemId, ActorId, access, ct);
        return result.IsSuccess ? Ok(result.Value) : NotFound(result.Error);
    }
}

/// <summary>Limits of the count endpoints: one filter per tab, the built-in one and every saved tab.</summary>
internal static class OperationsCounts
{
    public const int MaxFilters = 21;
    public static readonly NWFM.Shared.Results.Error TooMany = new("Operations.Counts.TooMany", "Too many filters in one request.");
}
