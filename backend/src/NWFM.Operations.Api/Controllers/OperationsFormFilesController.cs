using FormEngine.Application.Uploads.Commands.DeleteFormFile;
using FormEngine.Application.Uploads.Commands.UploadFormFile;
using FormEngine.Application.Uploads.Queries.GetFormFile;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using NWFM.Shared.Constants;
using Workflow.Application.Workspace;

namespace NWFM.Operations.Api.Controllers;

/// <summary>A file picked for one field of a work item's active form.</summary>
public sealed class OperationsFormFileUpload
{
    public IFormFile? File { get; init; }

    /// <summary>The field (<c>data_name</c>) the file was picked for.</summary>
    public string DataName { get; init; } = string.Empty;
}

/// <summary>
/// Media for a work item's form, scoped to that work item. Unlike the management upload endpoint, the
/// client never names the form, version or context: they are the work item's active form visit, and
/// only someone who may act on the task can attach to it. Reading a file keeps the Form Engine rule —
/// the uploader, an administrator or a submissions reviewer — after checking the request is in coverage.
/// </summary>
[ApiController]
[Route("api/operations/tasks/{workItemId:guid}/files")]
[Authorize(Policy = Hosting.OperationsPolicies.Operators)]
public sealed class OperationsFormFilesController(IWorkflowOperationsBoard board, ISender sender) : OperationsControllerBase
{
    [HttpPost]
    [Authorize(Policy = NwfmPolicies.ClaimTasks)]
    public async Task<IActionResult> Upload(Guid workItemId, [FromForm] OperationsFormFileUpload request, CancellationToken ct)
    {
        if (request.File is null || request.File.Length == 0)
            return BadRequest(new { isSuccess = false, error = new { code = "FormEngine.File.Empty", message = "Choose a file to upload." } });
        var target = await board.FormTargetAsync(workItemId, ActorId, ct);
        if (target.IsFailure) return Failure(target.Error);

        await using var content = request.File.OpenReadStream();
        var result = await sender.Send(new UploadFormFileCommand
        {
            FormDefinitionId = target.Value.FormId,
            VersionNo = target.Value.VersionNo,
            DataName = request.DataName,
            FileName = request.File.FileName,
            ContentType = request.File.ContentType,
            SizeBytes = request.File.Length,
            ContextType = "WorkItem",
            ContextId = target.Value.ContextId,
            Content = content,
        }, ct);
        return result.IsSuccess ? Ok(result) : BadRequest(result);
    }

    /// <summary>Removes the caller's own pending file (Form Engine refuses anyone else's, and claimed files).</summary>
    [HttpDelete("{fileId:guid}")]
    [Authorize(Policy = NwfmPolicies.ClaimTasks)]
    public async Task<IActionResult> Delete(Guid workItemId, Guid fileId, CancellationToken ct)
    {
        var target = await board.FormTargetAsync(workItemId, ActorId, ct);
        if (target.IsFailure) return Failure(target.Error);
        var result = await sender.Send(new DeleteFormFileCommand(fileId), ct);
        return result.IsSuccess ? Ok(result) : BadRequest(result);
    }

    [HttpGet("{fileId:guid}")]
    public async Task<IActionResult> Download(Guid workItemId, Guid fileId, CancellationToken ct)
    {
        if (!await board.CanViewWorkItemAsync(workItemId, ct)) return NotFound();
        var result = await sender.Send(new GetFormFileQuery(fileId), ct);
        if (result.IsFailure) return NotFound();
        return File(result.Value.Content, result.Value.ContentType, result.Value.FileName);
    }
}
