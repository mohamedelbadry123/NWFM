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

[ApiController]
[Route("api/operations/instances")]
[Authorize(Policy = OperationsPolicies.Operators)]
public sealed class OperationsInstancesController(IWorkflowWorkspace workspace, IWorkflowOperationsBoard board, ISender sender,
    ICurrentTenant tenant, IAuthorizationService authorization) : OperationsControllerBase
{
    /// <summary>
    /// The instance tree with every activity, its tasks, deadlines, permitted actions and history.
    /// Accounts without ClaimTasks may follow work but are told why they cannot act.
    /// </summary>
    [HttpGet("{instanceId:guid}")]
    [ProducesResponseType(typeof(WorkspaceDetail), StatusCodes.Status200OK)]
    public async Task<IActionResult> Get(Guid instanceId, CancellationToken ct)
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
        return Ok(detail);
    }

    /// <summary>Who holds each open task and who else is eligible to take it.</summary>
    [HttpGet("{instanceId:guid}/assignees")]
    [ProducesResponseType(typeof(IReadOnlyList<OperationsTaskAudience>), StatusCodes.Status200OK)]
    public async Task<IActionResult> Assignees(Guid instanceId, CancellationToken ct)
    {
        var result = await board.AudienceAsync(instanceId, ct);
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
