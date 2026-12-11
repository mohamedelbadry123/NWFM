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
    /// The activity overview: header (identity, status, location, main data), every Task Type visited so far with only
    /// its identity and status, whether none, one or several Task Types are current, and the main workflow map with the
    /// current positions and the paths that may follow.
    /// </summary>
    [HttpGet("{instanceId:guid}")]
    [ProducesResponseType(typeof(ActivityOverviewDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> Overview(Guid instanceId, CancellationToken ct)
    {
        var result = await details.OverviewAsync(instanceId, await AccessAsync(), ct);
        return result.IsSuccess ? Ok(result.Value) : NotFound(result.Error);
    }

    /// <summary>
    /// The same header and the sole current Task Type: its steps in this visit, their forms, what the caller may do on
    /// each task and its More Info. With no current Task Type, or several at once, <c>currentTaskType</c> is null and
    /// <c>currentState</c> says which; the server never picks one.
    /// </summary>
    [HttpGet("{instanceId:guid}/current-task-type")]
    [ProducesResponseType(typeof(ActivityCurrentTaskTypeDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> CurrentTaskType(Guid instanceId, CancellationToken ct)
    {
        var result = await details.CurrentTaskTypeAsync(instanceId, Context.ActorId, await AccessAsync(), ct);
        return result.IsSuccess ? Ok(result.Value) : NotFound(result.Error);
    }

    private async Task<ActivityDetailAccess> AccessAsync() => new(
        (await authorization.AuthorizeAsync(User, NwfmPolicies.ClaimTasks)).Succeeded,
        (await authorization.AuthorizeAsync(User, NwfmPolicies.ManageInstances)).Succeeded);
}
