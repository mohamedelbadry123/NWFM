using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using NWFM.Operations.Api.Hosting;
using NWFM.Shared.Constants;
using NWFM.Shared.Integration.Organization;
using NWFM.Shared.Organization;
using Workflow.Application.Workspace;

namespace NWFM.Operations.Api.Controllers;

/// <summary>A place an instance of the workflow may be started, named for the person choosing it.</summary>
public sealed record OperationsStartLocation(string Level, string Code, string? NameEn, string? NameAr, OrgLocation Location);

/// <summary>
/// A published main workflow within the operator's coverage. <see cref="FieldActivityCode"/> is the Field Activity Type
/// it declares: creating a field activity picks the type, and the type picks the workflow.
/// </summary>
public sealed record OperationsWorkflow(Guid Id, string Name, string? NameAr, string? DefinitionKey, Guid VersionId, int VersionNumber,
    bool CanStart, IReadOnlyList<OperationsStartLocation> StartLocations, Guid? FieldActivityTypeId = null, string? FieldActivityCode = null);

public sealed record OperationsStartRequest(Guid RequestId, string? Reference, OrgLocation? Location = null,
    string? DepartmentCode = null, string? Priority = null, DateTime? DueAt = null, string? Notes = null,
    decimal? Latitude = null, decimal? Longitude = null, string? Address = null,
    Dictionary<string, System.Text.Json.JsonElement>? Parameters = null);

/// <summary>
/// The filters the Field activities grid sends. <see cref="WorkflowId"/> narrows to one main workflow;
/// <see cref="BusinessStatusCode"/> keeps the requests whose Activity status the workflow last set to that code
/// (applied in this host, see <see cref="OperationsStatusFilter"/>).
/// </summary>
public sealed record OperationsInstanceFilter(string? Status = null, string? Search = null, bool Mine = false, int Take = 100,
    string? Priority = null, string? DepartmentCode = null, string? ClusterCode = null, string? CbuCode = null,
    string? BranchCode = null, string? OperationAreaCode = null, DateOnly? StartedFrom = null, DateOnly? StartedTo = null,
    Guid? WorkflowId = null, string? ActivityTypeCode = null, string? BusinessStatusCode = null)
{
    public OperationsInstanceQuery ToQuery() => new(Status, Search, Mine, Take, Priority, DepartmentCode, ClusterCode, CbuCode,
        BranchCode, OperationAreaCode, StartedFrom, StartedTo, ActivityTypeCode);
}

[ApiController]
[Route("api/operations/workflows")]
[Authorize(Policy = OperationsPolicies.Operators)]
public sealed class OperationsWorkflowsController(IWorkflowWorkspace workspace, IWorkflowOperationsBoard board,
    IOrgDirectory directory, IAuthorizationService authorization) : OperationsControllerBase
{
    /// <summary>The workflow tabs. The designer configuration is not part of the operations contract.</summary>
    [HttpGet]
    [ProducesResponseType(typeof(IReadOnlyList<OperationsWorkflow>), StatusCodes.Status200OK)]
    public async Task<IActionResult> List(CancellationToken ct)
    {
        var canStart = (await authorization.AuthorizeAsync(User, NwfmPolicies.StartWorkflows)).Succeeded;
        var catalog = await workspace.CatalogAsync(ct);
        var scopes = catalog.SelectMany(w => w.StartScopes ?? []).ToList();
        var names = new Dictionary<(string, string), OrgUnitName>();
        foreach (var level in scopes.GroupBy(s => s.Level))
            foreach (var (code, name) in await directory.GetUnitNamesAsync(level.Key, level.Select(s => s.Code).Distinct().ToList(), ct))
                names[(level.Key, code)] = name;

        return Ok(catalog.Select(w =>
        {
            var settings = SettingsOf(w.WorkspaceJson);
            return new OperationsWorkflow(w.Id, w.Name, w.NameAr, w.DefinitionKey, w.VersionId, w.VersionNumber, canStart,
                (w.StartScopes ?? []).Select(s =>
                {
                    var name = names.GetValueOrDefault((s.Level, s.Code));
                    return new OperationsStartLocation(s.Level, s.Code, name?.NameEn, name?.NameAr, LocationOf(s));
                }).ToList(), settings?.FieldActivityTypeId, settings?.FieldActivityCode);
        }).ToList());
    }

    /// <summary>The version's settings; unreadable ones count as none, so the workflow is listed without an activity type.</summary>
    private static Workflow.Domain.Entities.WorkflowWorkspaceDefinition? SettingsOf(string? json)
    {
        try { return Workflow.Domain.Entities.WorkflowWorkspaceDefinition.Read(json); }
        catch (System.Text.Json.JsonException) { return null; }
    }

    [HttpGet("{definitionId:guid}/instances")]
    [ProducesResponseType(typeof(IReadOnlyList<OperationsInstanceRow>), StatusCodes.Status200OK)]
    public async Task<IActionResult> Instances(Guid definitionId, [FromQuery] OperationsInstanceFilter filter, CancellationToken ct = default) =>
        Ok(await OperationsStatusFilter.InstancesAsync(board, definitionId, filter, ActorId, ct));

    /// <summary>Starts an instance. The request ID makes a repeated submission return the same instance.</summary>
    [HttpPost("{definitionId:guid}/instances")]
    [Authorize(Policy = NwfmPolicies.StartWorkflows)]
    public async Task<IActionResult> Start(Guid definitionId, OperationsStartRequest input, CancellationToken ct)
    {
        var result = await workspace.StartAsync(definitionId, new WorkspaceStartInput(input.RequestId, input.Reference, IsDemo: false, input.Location,
                new WorkspaceMainData(input.DepartmentCode, input.Priority, input.DueAt, input.Notes, input.Latitude, input.Longitude, input.Address), input.Parameters),
            ActorId, administrator: false, ct);
        return result.IsSuccess ? Ok(new { instanceId = result.Value }) : Failure(result.Error);
    }

    private static OrgLocation LocationOf(Workflow.Domain.Entities.WorkflowOrganizationScope scope) => new(
        scope.ClusterCode,
        scope.CbuCode,
        scope.Level == OrgLevels.Branch ? scope.Code : null,
        scope.Level == OrgLevels.OperationArea ? scope.Code : null);
}
