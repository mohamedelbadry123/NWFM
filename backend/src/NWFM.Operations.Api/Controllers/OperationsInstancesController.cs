using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using NWFM.Operations.Api.Hosting;
using NWFM.Shared.Abstractions;
using NWFM.Shared.Constants;
using Workflow.Application.Workspace;

namespace NWFM.Operations.Api.Controllers;

public sealed record OperationsCancelRequest(Guid RequestId, string Reason);

/// <summary>
/// The Field activities grid, its counts and popups, and the commands on a request. A request's details are read from
/// the workflow API's field activity reads (<c>GET api/workflow/activities/{id}</c> and <c>.../current-task-type</c>),
/// which this host serves in process.
/// </summary>
[ApiController]
[Route("api/operations/instances")]
[Authorize(Policy = OperationsPolicies.Operators)]
public sealed class OperationsInstancesController(IWorkflowOperationsBoard board, ICurrentTenant tenant, IAuthorizationService authorization)
    : OperationsControllerBase
{
    /// <summary>
    /// The More Info of every Task Type the field activity has started, oldest first, read live for the caller.
    /// The workflow reader checks ViewInstances and coverage; an unknown, out-of-coverage or sub-workflow
    /// instance reads as not found.
    /// </summary>
    [HttpGet("{instanceId:guid}/more-info")]
    [ProducesResponseType(typeof(IReadOnlyList<TaskTypeMoreInfoDto>), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> MoreInfo(Guid instanceId, [FromServices] IWorkItemMoreInfo moreInfo, CancellationToken ct)
    {
        var result = await moreInfo.ReadInstanceTaskTypesAsync(tenant.OrganizationId, instanceId, ActorId, ct);
        return result.IsSuccess ? Ok(result.Value) : MoreInfoFailure(result.Error);
    }

    /// <summary>The request's main data: reference, location, department, priority, due date, notes and map point.</summary>
    [HttpGet("{instanceId:guid}/main-data")]
    [ProducesResponseType(typeof(OperationsMainData), StatusCodes.Status200OK)]
    public async Task<IActionResult> MainData(Guid instanceId, CancellationToken ct)
    {
        var result = await board.MainDataAsync(instanceId, ct);
        if (result.IsFailure) return Failure(result.Error);
        var canManage = (await authorization.AuthorizeAsync(User, NwfmPolicies.ManageInstances)).Succeeded;
        return Ok(result.Value with { Editable = result.Value.Editable && canManage });
    }

    /// <summary>Replaces the request's main data. Its location follows the start rules and the caller's coverage.</summary>
    [HttpPut("{instanceId:guid}")]
    [Authorize(Policy = NwfmPolicies.ManageInstances)]
    public async Task<IActionResult> Update(Guid instanceId, OperationsMainDataInput input, CancellationToken ct)
    {
        var result = await board.UpdateMainDataAsync(instanceId, input, ActorId, ct);
        return result.IsSuccess ? NoContent() : Failure(result.Error);
    }

    /// <summary>Cancels the request and its running sub-workflows, recording why.</summary>
    [HttpPost("{instanceId:guid}/cancel")]
    [Authorize(Policy = NwfmPolicies.ManageInstances)]
    public async Task<IActionResult> Cancel(Guid instanceId, OperationsCancelRequest input, CancellationToken ct)
    {
        var result = await board.CancelAsync(instanceId, input.RequestId, input.Reason, ActorId, ct);
        return result.IsSuccess ? NoContent() : Failure(result.Error);
    }

    /// <summary>The Field activities grid: requests across every main workflow in coverage, newest first.</summary>
    [HttpGet]
    [ProducesResponseType(typeof(IReadOnlyList<OperationsInstanceRow>), StatusCodes.Status200OK)]
    public async Task<IActionResult> List([FromQuery] OperationsInstanceFilter filter, CancellationToken ct = default) =>
        Ok(await OperationsStatusFilter.InstancesAsync(board, filter.WorkflowId, filter, ActorId, ct));

    /// <summary>How many requests each filter matches (a saved tab's badge), capped at the grid's row limit.</summary>
    [HttpPost("counts")]
    [ProducesResponseType(typeof(IReadOnlyList<int>), StatusCodes.Status200OK)]
    public async Task<IActionResult> Counts([FromBody] IReadOnlyList<OperationsInstanceFilter> filters, CancellationToken ct = default) =>
        filters.Count > OperationsCounts.MaxFilters
            ? BadRequest(OperationsCounts.TooMany)
            : Ok(await OperationsStatusFilter.InstanceCountsAsync(board, filters, ActorId, ct));

    /// <summary>
    /// Every task of the field activity this instance belongs to — its request tree, sub-workflows included — in
    /// every status, open first: what the field-activity tracking popup lists.
    /// </summary>
    [HttpGet("{instanceId:guid}/tasks")]
    [ProducesResponseType(typeof(IReadOnlyList<OperationsTaskRow>), StatusCodes.Status200OK)]
    public async Task<IActionResult> Tasks(Guid instanceId, CancellationToken ct)
    {
        var result = await board.FieldActivityTasksAsync(instanceId, ActorId, ct);
        return result.IsSuccess ? Ok(result.Value) : Failure(result.Error);
    }
}
