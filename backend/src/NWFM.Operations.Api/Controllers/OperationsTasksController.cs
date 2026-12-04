using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using NWFM.Shared.Constants;
using Workflow.Application.Workspace;

namespace NWFM.Operations.Api.Controllers;

/// <summary>A task action: a configured outcome key (e.g. APPROVE, REJECT) or <c>comment</c>.</summary>
public sealed record OperationsTaskAction(Guid RequestId, string Action, string? Comment = null,
    Dictionary<string, JsonElement>? FormValues = null, Guid? FormVisitId = null);

public sealed record OperationsTaskComment(Guid RequestId, string Comment);

public sealed record OperationsTeamAssignment(Guid RequestId, Guid TeamId, string? Comment = null);

public sealed record OperationsBulkTasks(IReadOnlyList<Guid>? WorkItemIds);

public sealed record OperationsBulkTeamAssignment(IReadOnlyList<OperationsBulkItem>? Items, Guid TeamId, string? Comment = null);

public sealed record OperationsBulkTeamClear(IReadOnlyList<OperationsBulkItem>? Items);

/// <summary>
/// Task actions run through the workspace runtime, which checks the operator's real group or role
/// membership, coverage, task state and the request ID's idempotency under the instance lock.
/// </summary>
[ApiController]
[Route("api/operations/tasks")]
[Authorize(Policy = NwfmPolicies.ClaimTasks)]
public sealed class OperationsTasksController(IWorkflowWorkspace workspace, IWorkflowOperationsBoard board) : OperationsControllerBase
{
    /// <summary>Field teams that may hold this task: their territory covers the request and the step, and overlaps yours.</summary>
    [HttpGet("{workItemId:guid}/eligible-teams")]
    [Authorize(Policy = NwfmPolicies.AssignTasks)]
    [ProducesResponseType(typeof(IReadOnlyList<OperationsEligibleTeam>), StatusCodes.Status200OK)]
    public async Task<IActionResult> EligibleTeams(Guid workItemId, CancellationToken ct)
    {
        var result = await board.EligibleTeamsAsync(workItemId, ct);
        return result.IsSuccess ? Ok(result.Value) : Failure(result.Error);
    }

    /// <summary>Hands the task to a field team; only that team's users can then take it.</summary>
    [HttpPost("{workItemId:guid}/team")]
    [Authorize(Policy = NwfmPolicies.AssignTasks)]
    public async Task<IActionResult> AssignTeam(Guid workItemId, OperationsTeamAssignment input, CancellationToken ct)
    {
        var result = await board.AssignTeamAsync(workItemId, input.RequestId, input.TeamId, input.Comment, ActorId, ct);
        return result.IsSuccess ? NoContent() : Failure(result.Error);
    }

    /// <summary>Returns the task from its team to the configured roles or group.</summary>
    [HttpDelete("{workItemId:guid}/team")]
    [Authorize(Policy = NwfmPolicies.AssignTasks)]
    public async Task<IActionResult> ClearTeam(Guid workItemId, [FromQuery] Guid requestId, CancellationToken ct)
    {
        var result = await board.ClearTeamAsync(workItemId, requestId, ActorId, ct);
        return result.IsSuccess ? NoContent() : Failure(result.Error);
    }

    /// <summary>Field teams that may hold every listed task (a bulk selection): the teams common to each task's list.</summary>
    [HttpPost("eligible-teams")]
    [Authorize(Policy = NwfmPolicies.AssignTasks)]
    [ProducesResponseType(typeof(IReadOnlyList<OperationsEligibleTeam>), StatusCodes.Status200OK)]
    public async Task<IActionResult> EligibleTeamsFor(OperationsBulkTasks input, CancellationToken ct)
    {
        var result = await board.EligibleTeamsForAsync(input.WorkItemIds ?? [], ct);
        return result.IsSuccess ? Ok(result.Value) : Failure(result.Error);
    }

    /// <summary>Hands each listed task to one field team. Each task succeeds or fails on its own; the result lists both.</summary>
    [HttpPost("team/bulk")]
    [Authorize(Policy = NwfmPolicies.AssignTasks)]
    [ProducesResponseType(typeof(IReadOnlyList<OperationsBulkResult>), StatusCodes.Status200OK)]
    public async Task<IActionResult> AssignTeamBulk(OperationsBulkTeamAssignment input, CancellationToken ct)
    {
        var result = await board.AssignTeamBulkAsync(input.Items ?? [], input.TeamId, input.Comment, ActorId, ct);
        return result.IsSuccess ? Ok(result.Value) : BadRequest(result.Error);
    }

    /// <summary>Returns each listed task from its team to the configured roles or group, reporting each one.</summary>
    [HttpPost("team/bulk-clear")]
    [Authorize(Policy = NwfmPolicies.AssignTasks)]
    [ProducesResponseType(typeof(IReadOnlyList<OperationsBulkResult>), StatusCodes.Status200OK)]
    public async Task<IActionResult> ClearTeamBulk(OperationsBulkTeamClear input, CancellationToken ct)
    {
        var result = await board.ClearTeamBulkAsync(input.Items ?? [], ActorId, ct);
        return result.IsSuccess ? Ok(result.Value) : BadRequest(result.Error);
    }

    [HttpPost("{workItemId:guid}/actions")]
    public async Task<IActionResult> Act(Guid workItemId, OperationsTaskAction input, CancellationToken ct)
    {
        if (input.Action.Equals("comment", StringComparison.OrdinalIgnoreCase))
            return BadRequest(new { code = "Workflow.Workspace.Invalid", message = "Use the comments endpoint to add a comment." });
        var result = await workspace.ActAsync(workItemId,
            new WorkspaceActionInput(input.RequestId, input.Action, input.Comment, input.FormValues, DemoActorId: null, input.FormVisitId),
            ActorId, administrator: false, ct);
        return result.IsSuccess ? NoContent() : Failure(result.Error);
    }

    /// <summary>A standalone comment. It is recorded in history and never completes the task.</summary>
    [HttpPost("{workItemId:guid}/comments")]
    public async Task<IActionResult> Comment(Guid workItemId, OperationsTaskComment input, CancellationToken ct)
    {
        var result = await workspace.ActAsync(workItemId, new WorkspaceActionInput(input.RequestId, "comment", input.Comment),
            ActorId, administrator: false, ct);
        return result.IsSuccess ? NoContent() : Failure(result.Error);
    }
}
