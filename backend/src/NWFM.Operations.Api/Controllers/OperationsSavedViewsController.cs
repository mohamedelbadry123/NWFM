using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using NWFM.Operations.Api.Hosting;
using Workflow.Application.Workspace;

namespace NWFM.Operations.Api.Controllers;

public sealed record OperationsSavedViewRename(string NameEn, string? NameAr);
public sealed record OperationsSavedViewFilter(JsonElement Filter);
public sealed record OperationsSavedViewOrder(string Page, IReadOnlyList<Guid> Ids);

/// <summary>
/// The signed-in operator's own saved tabs on the Field activities and Tasks grids. Every action works only on the
/// caller's tabs; anyone else's reads as not found.
/// </summary>
[ApiController]
[Route("api/operations/views")]
[Authorize(Policy = OperationsPolicies.Operators)]
public sealed class OperationsSavedViewsController(IOperationsSavedViews views) : OperationsControllerBase
{
    [HttpGet]
    [ProducesResponseType(typeof(IReadOnlyList<OperationsSavedViewDto>), StatusCodes.Status200OK)]
    public async Task<IActionResult> List([FromQuery] string page, CancellationToken ct)
    {
        var result = await views.ListAsync(page, ActorId, ct);
        return result.IsSuccess ? Ok(result.Value) : Failure(result.Error);
    }

    [HttpPost]
    [ProducesResponseType(typeof(OperationsSavedViewDto), StatusCodes.Status200OK)]
    public async Task<IActionResult> Create(OperationsSavedViewInput input, CancellationToken ct)
    {
        var result = await views.CreateAsync(input, ActorId, ct);
        return result.IsSuccess ? Ok(result.Value) : Failure(result.Error);
    }

    [HttpPut("{id:guid}")]
    public async Task<IActionResult> Rename(Guid id, OperationsSavedViewRename input, CancellationToken ct)
    {
        var result = await views.RenameAsync(id, input.NameEn, input.NameAr, ActorId, ct);
        return result.IsSuccess ? NoContent() : Failure(result.Error);
    }

    [HttpPut("{id:guid}/filter")]
    public async Task<IActionResult> UpdateFilter(Guid id, OperationsSavedViewFilter input, CancellationToken ct)
    {
        var result = await views.UpdateFilterAsync(id, input.Filter, ActorId, ct);
        return result.IsSuccess ? NoContent() : Failure(result.Error);
    }

    [HttpPut("order")]
    public async Task<IActionResult> Reorder(OperationsSavedViewOrder input, CancellationToken ct)
    {
        var result = await views.ReorderAsync(input.Page, input.Ids ?? [], ActorId, ct);
        return result.IsSuccess ? NoContent() : Failure(result.Error);
    }

    [HttpDelete("{id:guid}")]
    public async Task<IActionResult> Delete(Guid id, CancellationToken ct)
    {
        var result = await views.DeleteAsync(id, ActorId, ct);
        return result.IsSuccess ? NoContent() : Failure(result.Error);
    }
}
