using Auth.Application.Lookups.Queries;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using NWFM.Operations.Api.Hosting;

namespace NWFM.Operations.Api.Controllers;

/// <summary>Paging and filters for one lookup list, as the shared org-scope picker sends them.</summary>
public sealed record OperationsLookupQuery(int PageNumber = 1, int PageSize = 50, string? SearchTerm = null, string? ParentCode = null);

/// <summary>
/// Read-only org units for the start, edit and filter pickers: clusters, CBUs, branches, operation areas
/// and departments. Only active units are listed, in the management API's envelope so the shared
/// picker reads them unchanged. Lookup administration stays in the management application, and every
/// write still re-checks the caller's coverage, so listing a unit grants nothing.
/// </summary>
[ApiController]
[Route("api/operations/lookups")]
[Authorize(Policy = OperationsPolicies.Operators)]
public sealed class OperationsLookupsController(ISender sender) : OperationsControllerBase
{
    private const int MaxPageSize = 500;

    [HttpGet("clusters")]
    public Task<IActionResult> Clusters([FromQuery] OperationsLookupQuery query, CancellationToken ct) => List("Cluster", query, ct);

    [HttpGet("cbus")]
    public Task<IActionResult> Cbus([FromQuery] OperationsLookupQuery query, CancellationToken ct) => List("Cbu", query, ct);

    [HttpGet("branches")]
    public Task<IActionResult> Branches([FromQuery] OperationsLookupQuery query, CancellationToken ct) => List("Branch", query, ct);

    [HttpGet("operation-areas")]
    public Task<IActionResult> OperationAreas([FromQuery] OperationsLookupQuery query, CancellationToken ct) => List("OperationArea", query, ct);

    [HttpGet("departments")]
    public Task<IActionResult> Departments([FromQuery] OperationsLookupQuery query, CancellationToken ct) => List("Department", query, ct);

    [HttpGet("field-activity-types")]
    public Task<IActionResult> FieldActivityTypes([FromQuery] OperationsLookupQuery query, CancellationToken ct) => List("FieldActivityType", query, ct);

    private async Task<IActionResult> List(string type, OperationsLookupQuery query, CancellationToken ct) =>
        Ok(await sender.Send(new GetLookupsQuery
        {
            LookupType = type,
            PageNumber = Math.Max(1, query.PageNumber),
            PageSize = Math.Clamp(query.PageSize, 1, MaxPageSize),
            SearchTerm = query.SearchTerm,
            ParentCode = query.ParentCode,
            IsActive = true,
        }, ct));
}
