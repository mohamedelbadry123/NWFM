using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using NWFM.Shared.Constants;
using Workflow.Application.Workspace;

namespace Workflow.Api.Controllers;

/// <summary>
/// A field activity (the root request of a main workflow) for the people who follow or work it. Only the root ID is
/// accepted: a sub-workflow, an unknown request and one outside the caller's coverage all answer 404 alike.
/// The operations host exposes this controller alone from the workflow API (see its controller feature provider).
/// </summary>
[ApiController]
[Route("api/workflow/activities")]
[Authorize(Policy = NwfmPolicies.ActivityDetailReaders)]
public sealed class WorkflowActivityDetailsController(IWorkflowActivityDetails details, IAuthorizationService authorization) : WorkflowControllerBase
{
    /// <summary>
    /// The whole activity: header (identity, status, location, main data), the main workflow map with the current
    /// positions and the paths that may follow, and every Task Type visit in full — completed, repeated and parallel ones
    /// included, in start order — each with its Task Type information, More Info, steps (call steps and nested runs
    /// included), tasks and forms, plus every step the request itself owns. The whole tree is read once.
    /// </summary>
    [HttpGet("{instanceId:guid}")]
    [ProducesResponseType(typeof(ActivityDetailsDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> Details(Guid instanceId, CancellationToken ct)
    {
        var result = await details.DetailsAsync(instanceId, Context.ActorId, await AccessAsync(), ct);
        return result.IsSuccess ? Ok(result.Value) : NotFound(result.Error);
    }

    /// <summary>
    /// One Task Type visit on its own, in the same shape as in the activity read, with the header, the map and the visits
    /// current now. <paramref name="visitId"/> names a visited Task Type execution of this root; <paramref name="workItemId"/>
    /// a task of this root, whose owning visit the server resolves (a task the request itself owns answers 404 with
    /// <c>Workflow.Activity.NoTaskType</c>); anything else answers 404. Naming both answers 400. With neither, the
    /// agreed current-Task-Type shape (<see cref="ActivityCurrentTaskTypeResponse"/>): <c>activity</c>, <c>currentState</c>,
    /// <c>currentTaskType</c> (the sole current Task Type; null with none, or several at once, and <c>currentState</c>
    /// says which; the server never picks one) and <c>activitySteps</c>.
    /// </summary>
    [HttpGet("{instanceId:guid}/current-task-type")]
    [ProducesResponseType(typeof(ActivityTaskTypeViewDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> TaskType(Guid instanceId, [FromQuery] Guid? visitId, [FromQuery] Guid? workItemId, CancellationToken ct)
    {
        var selector = new ActivityTaskTypeSelector(visitId, workItemId);
        var result = await details.TaskTypeAsync(instanceId, selector, Context.ActorId, await AccessAsync(), ct);
        if (result.IsSuccess) return selector.IsCurrent ? Ok(ActivityCurrentTaskTypeResponse.From(result.Value)) : Ok(result.Value);
        return result.Error == ActivityDetailErrors.SelectorConflict ? BadRequest(result.Error) : NotFound(result.Error);
    }

    private async Task<ActivityDetailAccess> AccessAsync() => new(
        (await authorization.AuthorizeAsync(User, NwfmPolicies.ClaimTasks)).Succeeded,
        (await authorization.AuthorizeAsync(User, NwfmPolicies.ManageInstances)).Succeeded);
}

/// <summary>
/// The no-selector <c>current-task-type</c> body existing clients read: the sole current Task Type under
/// <c>currentTaskType</c> (null with none or several), with the header and the request's own open steps. It reuses the
/// view's objects as they are; selector reads keep <see cref="ActivityTaskTypeViewDto"/> and its <c>taskType</c>.
/// </summary>
public sealed record ActivityCurrentTaskTypeResponse(ActivityHeaderDto Activity, string CurrentState, ActivityTaskTypeDetailDto? CurrentTaskType,
    IReadOnlyList<ActivityStepDto> ActivitySteps)
{
    public static ActivityCurrentTaskTypeResponse From(ActivityTaskTypeViewDto view) =>
        new(view.Activity, view.CurrentState, view.TaskType, view.ActivitySteps);
}
