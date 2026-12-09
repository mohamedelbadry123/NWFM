using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using NWFM.Operations.Api.Hosting;
using NWFM.Shared.Abstractions;
using NWFM.Shared.Constants;
using Workflow.Application.DTOs;
using Workflow.Application.Queries.GetWorkflowLiveGraph;
using Workflow.Application.Workspace;

namespace NWFM.Operations.Api.Controllers;

public sealed record OperationsCancelRequest(Guid RequestId, string Reason);

[ApiController]
[Route("api/operations/instances")]
[Authorize(Policy = OperationsPolicies.Operators)]
public sealed class OperationsInstancesController(IWorkflowWorkspace workspace, IWorkflowOperationsBoard board, ISender sender,
    ICurrentTenant tenant, IAuthorizationService authorization) : OperationsControllerBase
{
    /// <summary>
    /// The instance tree with every activity, its tasks, deadlines, permitted actions and history.
    /// Each Task Type (main activity) carries its business status, its current steps and its More Info
    /// panel, all shaped by the published workflow, so the client renders them as they come.
    /// Accounts without ClaimTasks may follow work but are told why they cannot act.
    /// </summary>
    [HttpGet("{instanceId:guid}")]
    [ProducesResponseType(typeof(WorkspaceDetail), StatusCodes.Status200OK)]
    public async Task<IActionResult> Get(Guid instanceId, [FromServices] IWorkItemMoreInfo moreInfo, CancellationToken ct)
    {
        var result = await workspace.GetAsync(instanceId, ActorId, administrator: false, demoActorId: null, ct);
        if (result.IsFailure) return Failure(result.Error);
        var detail = result.Value with { DemoActors = [] };
        if (!(await authorization.AuthorizeAsync(User, NwfmPolicies.ClaimTasks)).Succeeded)
            detail = detail with
            {
                Tree = detail.Tree.Select(run => run with
                {
                    Activities = run.Activities.Select(activity => activity with
                    {
                        Tasks = activity.Tasks.Select(task => task with { CanAct = false, DisabledReason = "Your account can follow this instance but cannot perform task actions." }).ToList()
                    }).ToList()
                }).ToList()
            };
        // As the workflow workspace does: only a root whose Task Types have started has More Info to read.
        IReadOnlyList<TaskTypeMoreInfoDto> panels = [];
        if (detail.Tree.FirstOrDefault() is { ParentInstanceId: null } root
            && root.Activities.Any(activity => activity.Type == "MainActivity" && activity.Status != "Pending"))
        {
            var visits = await moreInfo.ReadInstanceTaskTypesAsync(tenant.OrganizationId, instanceId, ActorId, ct);
            if (visits.IsSuccess) panels = visits.Value;
        }
        return Ok(detail.WithTaskTypeDetails(panels));
    }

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

    /// <summary>The More Info of one Task Type visit (a main activity execution) of the field activity, read live.</summary>
    [HttpGet("{instanceId:guid}/task-types/{executionId:guid}/more-info")]
    [ProducesResponseType(typeof(TaskTypeMoreInfoDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> TaskTypeMoreInfo(Guid instanceId, Guid executionId, [FromServices] IWorkItemMoreInfo moreInfo,
        CancellationToken ct)
    {
        var result = await moreInfo.ReadTaskTypeAsync(tenant.OrganizationId, instanceId, executionId, ActorId, ct);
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

    /// <summary>Who holds each open task and who else is eligible to take it.</summary>
    [HttpGet("{instanceId:guid}/assignees")]
    [ProducesResponseType(typeof(IReadOnlyList<OperationsTaskAudience>), StatusCodes.Status200OK)]
    public async Task<IActionResult> Assignees(Guid instanceId, CancellationToken ct)
    {
        var result = await board.AudienceAsync(instanceId, ct);
        return result.IsSuccess ? Ok(result.Value) : Failure(result.Error);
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

    /// <summary>
    /// The designer-shaped graph of one execution (the root or a child) with each node's runtime status.
    /// Coverage is checked first: the graph query itself is only tenant-scoped.
    /// </summary>
    [HttpGet("{instanceId:guid}/graph")]
    [ProducesResponseType(typeof(WorkflowLiveGraphDto), StatusCodes.Status200OK)]
    public async Task<IActionResult> Graph(Guid instanceId, CancellationToken ct)
    {
        if (!await board.CanViewAsync(instanceId, ct)) return NotFound();
        var result = await sender.Send(new GetWorkflowLiveGraphQuery(instanceId, tenant.OrganizationId, SuperAdmin: false), ct);
        return result.IsSuccess ? Ok(result.Value) : result.Error.Code.Contains("NotFound") ? NotFound() : BadRequest(result.Error);
    }
}
