using Microsoft.AspNetCore.Mvc;
using NWFM.Shared.Abstractions;
using NWFM.Shared.Results;

namespace NWFM.Operations.Api.Controllers;

/// <summary>
/// Operators always act as themselves: unlike the management workspace there is no administrator
/// demo actor or participant selector anywhere in this API.
/// </summary>
public abstract class OperationsControllerBase : ControllerBase
{
    protected Guid ActorId => HttpContext.RequestServices.GetRequiredService<IWorkflowActorContext>().ActorId;

    /// <summary>Unknown and out-of-coverage records read the same, so neither is disclosed.</summary>
    protected IActionResult Failure(Error error) =>
        error.Message is "Instance not found." or "Task not found." or "View not found." ? NotFound(error) : BadRequest(error);
}
