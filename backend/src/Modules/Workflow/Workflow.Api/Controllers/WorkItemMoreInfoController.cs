using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using NWFM.Shared.Constants;
using Workflow.Application.Workspace;

namespace Workflow.Api.Controllers;

[ApiController]
[Route("api/workflow/work-items")]
[Authorize(Policy = NwfmPolicies.ViewInstances)]
public sealed class WorkItemMoreInfoController(IWorkItemMoreInfo moreInfo) : WorkflowControllerBase
{
    [HttpGet("{workItemId:guid}/more-info")]
    [ProducesResponseType(typeof(WorkItemMoreInfoDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> Get(Guid workItemId, CancellationToken ct)
    {
        var result = await moreInfo.ReadAsync(Context.OrganizationId, workItemId, Context.ActorId, ct);
        if (result.IsSuccess) return Ok(result.Value);
        return result.Error.Code == "Workflow.ModuleDisabled" ? BadRequest(result.Error) : NotFound();
    }

    [HttpGet("/api/workflow/instances/{instanceId:guid}/task-types/{executionId:guid}/more-info")]
    [ProducesResponseType(typeof(TaskTypeMoreInfoDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> GetTaskType(Guid instanceId, Guid executionId, CancellationToken ct)
    {
        var result = await moreInfo.ReadTaskTypeAsync(Context.OrganizationId, instanceId, executionId, Context.ActorId, ct);
        return result.IsSuccess ? Ok(result.Value)
            : result.Error.Code == "Workflow.ModuleDisabled" ? BadRequest(result.Error) : NotFound();
    }

    [HttpGet("/api/workflow/instances/{instanceId:guid}/task-types/more-info")]
    [ProducesResponseType(typeof(IReadOnlyList<TaskTypeMoreInfoDto>), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> GetInstanceTaskTypes(Guid instanceId, CancellationToken ct)
    {
        var result = await moreInfo.ReadInstanceTaskTypesAsync(Context.OrganizationId, instanceId, Context.ActorId, ct);
        return result.IsSuccess ? Ok(result.Value)
            : result.Error.Code == "Workflow.ModuleDisabled" ? BadRequest(result.Error) : NotFound();
    }

    [HttpGet("{workItemId:guid}/task-type-more-info")]
    [ProducesResponseType(typeof(TaskTypeMoreInfoDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> GetTaskTypeForWorkItem(Guid workItemId, CancellationToken ct)
    {
        var result = await moreInfo.ReadTaskTypeForWorkItemAsync(Context.OrganizationId, workItemId, Context.ActorId, ct);
        return result.IsSuccess ? Ok(result.Value)
            : result.Error.Code == "Workflow.ModuleDisabled" ? BadRequest(result.Error) : NotFound();
    }
}
