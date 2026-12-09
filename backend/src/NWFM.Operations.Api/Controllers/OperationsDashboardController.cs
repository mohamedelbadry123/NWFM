using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using NWFM.Operations.Api.Hosting;
using Workflow.Application.Workspace;

namespace NWFM.Operations.Api.Controllers;

[ApiController]
[Route("api/operations/dashboard")]
[Authorize(Policy = OperationsPolicies.Operators)]
public sealed class OperationsDashboardController(IWorkflowOperationsBoard board) : OperationsControllerBase
{
    [HttpGet]
    [ProducesResponseType(typeof(OperationsSummary), StatusCodes.Status200OK)]
    public async Task<IActionResult> Get(CancellationToken ct) => Ok(await board.SummaryAsync(ActorId, ct));
}
