using System.Text.Json;
using NWFM.Shared.Results;

namespace Workflow.Application.Workspace;

/// <summary>A saved tab as its owner sees it. <see cref="Filter"/> is the grid's filter object.</summary>
public sealed record OperationsSavedViewDto(Guid Id, string Page, string NameEn, string? NameAr, JsonElement Filter, int SortOrder);

/// <summary>A new tab: the grid it belongs to, its names and the filters it opens with.</summary>
public sealed record OperationsSavedViewInput(string Page, string NameEn, string? NameAr, JsonElement Filter);

/// <summary>
/// The operator's own saved tabs on the operations grids (Field activities and Tasks). Each account sees and changes
/// only its own; another account's tab reads as "View not found.".
/// </summary>
public interface IOperationsSavedViews
{
    /// <summary>Tabs saved per account and grid.</summary>
    const int MaxPerPage = 20;

    Task<Result<IReadOnlyList<OperationsSavedViewDto>>> ListAsync(string page, Guid actor, CancellationToken ct);
    Task<Result<OperationsSavedViewDto>> CreateAsync(OperationsSavedViewInput input, Guid actor, CancellationToken ct);
    Task<Result> RenameAsync(Guid id, string nameEn, string? nameAr, Guid actor, CancellationToken ct);
    Task<Result> UpdateFilterAsync(Guid id, JsonElement filter, Guid actor, CancellationToken ct);
    /// <summary>Puts the grid's tabs in the given order; the list must name every one of them exactly once.</summary>
    Task<Result> ReorderAsync(string page, IReadOnlyList<Guid> ids, Guid actor, CancellationToken ct);
    Task<Result> DeleteAsync(Guid id, Guid actor, CancellationToken ct);
}
