using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using NWFM.Shared.Abstractions;
using NWFM.Shared.Results;
using Workflow.Application.Workspace;
using Workflow.Domain.Entities;
using Workflow.Infrastructure.Persistence;

namespace Workflow.Infrastructure.Services;

/// <summary>
/// Stores the operators' saved tabs. A filter is kept as the grid sent it, but only after its shape is checked:
/// a JSON object of the grid's known filter keys holding plain values, and one date-range object.
/// </summary>
internal sealed class OperationsSavedViews(WorkflowDbContext db, ICurrentTenant tenant) : IOperationsSavedViews
{
    private const string NotFound = "View not found.";

    private static readonly HashSet<string> CommonKeys =
    [
        "status", "search", "mine", "priority", "workflowId", "activityTypeCode",
        "clusterCode", "cbuCode", "branchCode", "operationAreaCode",
    ];

    /// <summary>The date-range key each grid saves: when the request started, or when the task is due.</summary>
    private static readonly Dictionary<string, string> RangeKey = new(StringComparer.Ordinal)
    {
        [OperationsSavedView.FieldActivitiesPage] = "started",
        [OperationsSavedView.TasksPage] = "due",
    };

    private static readonly HashSet<string> RangeKeys = ["preset", "from", "to"];

    public async Task<Result<IReadOnlyList<OperationsSavedViewDto>>> ListAsync(string page, Guid actor, CancellationToken ct)
    {
        if (!RangeKey.ContainsKey(page ?? "")) return Result.Failure<IReadOnlyList<OperationsSavedViewDto>>(Invalid("Unknown page."));
        var views = await Mine(actor).Where(v => v.Page == page).OrderBy(v => v.SortOrder).ThenBy(v => v.CreatedAt).ToListAsync(ct);
        return Result.Success<IReadOnlyList<OperationsSavedViewDto>>(views.Select(ToDto).ToList());
    }

    public async Task<Result<OperationsSavedViewDto>> CreateAsync(OperationsSavedViewInput input, Guid actor, CancellationToken ct)
    {
        if (actor == Guid.Empty) return Result.Failure<OperationsSavedViewDto>(Invalid("Sign in again."));
        if (!RangeKey.ContainsKey(input.Page ?? "")) return Result.Failure<OperationsSavedViewDto>(Invalid("Unknown page."));
        if (Names(input.NameEn, input.NameAr) is { IsFailure: true } names) return Result.Failure<OperationsSavedViewDto>(names.Error);
        if (FilterJson(input.Page!, input.Filter) is { IsFailure: true } filter) return Result.Failure<OperationsSavedViewDto>(filter.Error);

        var existing = await Mine(actor).Where(v => v.Page == input.Page).ToListAsync(ct);
        if (existing.Count >= IOperationsSavedViews.MaxPerPage)
            return Result.Failure<OperationsSavedViewDto>(Invalid($"You can save up to {IOperationsSavedViews.MaxPerPage} tabs here. Delete one first."));
        var (nameEn, nameAr) = Names(input.NameEn, input.NameAr).Value;
        if (existing.Any(v => SameName(v.NameEn, nameEn)))
            return Result.Failure<OperationsSavedViewDto>(Invalid("You already have a tab with this name."));

        var view = OperationsSavedView.Create(tenant.OrganizationId, actor, input.Page!, nameEn, nameAr,
            FilterJson(input.Page!, input.Filter).Value, existing.Count == 0 ? 0 : existing.Max(v => v.SortOrder) + 1);
        db.OperationsSavedViews.Add(view);
        await db.SaveChangesAsync(ct);
        return ToDto(view);
    }

    public async Task<Result> RenameAsync(Guid id, string nameEn, string? nameAr, Guid actor, CancellationToken ct)
    {
        var view = await Mine(actor).AsTracking().FirstOrDefaultAsync(v => v.Id == id, ct);
        if (view is null) return Result.Failure(Invalid(NotFound));
        var names = Names(nameEn, nameAr);
        if (names.IsFailure) return Result.Failure(names.Error);
        var (en, ar) = names.Value;
        if ((await Mine(actor).Where(v => v.Page == view.Page && v.Id != id).Select(v => v.NameEn).ToListAsync(ct)).Any(n => SameName(n, en)))
            return Result.Failure(Invalid("You already have a tab with this name."));
        view.Rename(en, ar);
        await db.SaveChangesAsync(ct);
        return Result.Success();
    }

    public async Task<Result> UpdateFilterAsync(Guid id, JsonElement filter, Guid actor, CancellationToken ct)
    {
        var view = await Mine(actor).AsTracking().FirstOrDefaultAsync(v => v.Id == id, ct);
        if (view is null) return Result.Failure(Invalid(NotFound));
        var json = FilterJson(view.Page, filter);
        if (json.IsFailure) return Result.Failure(json.Error);
        view.SetFilter(json.Value);
        await db.SaveChangesAsync(ct);
        return Result.Success();
    }

    public async Task<Result> ReorderAsync(string page, IReadOnlyList<Guid> ids, Guid actor, CancellationToken ct)
    {
        if (!RangeKey.ContainsKey(page ?? "")) return Result.Failure(Invalid("Unknown page."));
        var views = await Mine(actor).AsTracking().Where(v => v.Page == page).ToListAsync(ct);
        if (ids.Count != views.Count || ids.Distinct().Count() != ids.Count || !views.All(v => ids.Contains(v.Id)))
            return Result.Failure(Invalid("The order must list each of your tabs once. Reload the page and try again."));
        for (var index = 0; index < ids.Count; index++)
            views.Single(v => v.Id == ids[index]).MoveTo(index);
        await db.SaveChangesAsync(ct);
        return Result.Success();
    }

    public async Task<Result> DeleteAsync(Guid id, Guid actor, CancellationToken ct)
    {
        var view = await Mine(actor).AsTracking().FirstOrDefaultAsync(v => v.Id == id, ct);
        if (view is null) return Result.Failure(Invalid(NotFound));
        db.OperationsSavedViews.Remove(view);
        await db.SaveChangesAsync(ct);
        return Result.Success();
    }

    private IQueryable<OperationsSavedView> Mine(Guid actor) =>
        db.OperationsSavedViews.AsNoTracking().Where(v => v.OwnerUserId == actor && actor != Guid.Empty);

    private static bool SameName(string a, string b) => string.Equals(a, b, StringComparison.OrdinalIgnoreCase);

    private static Result<(string NameEn, string? NameAr)> Names(string? nameEn, string? nameAr)
    {
        var en = nameEn?.Trim() ?? "";
        var ar = string.IsNullOrWhiteSpace(nameAr) ? null : nameAr.Trim();
        if (en.Length == 0) return Result.Failure<(string, string?)>(Invalid("Enter the tab's English name."));
        if (en.Length > OperationsSavedView.NameMaxLength || ar?.Length > OperationsSavedView.NameMaxLength)
            return Result.Failure<(string, string?)>(Invalid($"Tab names can have up to {OperationsSavedView.NameMaxLength} characters."));
        return (en, ar);
    }

    /// <summary>The filter as stored: the grid's known keys only, plain values, and at most one well-formed date range.</summary>
    private static Result<string> FilterJson(string page, JsonElement filter)
    {
        if (filter.ValueKind != JsonValueKind.Object) return Result.Failure<string>(Invalid("The tab's filters are not valid."));
        var rangeKey = RangeKey[page];
        foreach (var property in filter.EnumerateObject())
        {
            if (property.Name == rangeKey)
            {
                if (property.Value.ValueKind == JsonValueKind.Null) continue;
                if (property.Value.ValueKind != JsonValueKind.Object
                    || property.Value.EnumerateObject().Any(p => !RangeKeys.Contains(p.Name) || !IsPlain(p.Value)))
                    return Result.Failure<string>(Invalid("The tab's date range is not valid."));
                continue;
            }
            if (!CommonKeys.Contains(property.Name) || !IsPlain(property.Value))
                return Result.Failure<string>(Invalid($"The tab's filters are not valid ({property.Name})."));
        }
        var json = filter.GetRawText();
        return json.Length > OperationsSavedView.FilterMaxLength
            ? Result.Failure<string>(Invalid("The tab's filters are too long."))
            : json;
    }

    private static bool IsPlain(JsonElement value) => value.ValueKind is JsonValueKind.String or JsonValueKind.Number
        or JsonValueKind.True or JsonValueKind.False or JsonValueKind.Null;

    private static OperationsSavedViewDto ToDto(OperationsSavedView view)
    {
        using var document = JsonDocument.Parse(view.FilterJson);
        return new OperationsSavedViewDto(view.Id, view.Page, view.NameEn, view.NameAr, document.RootElement.Clone(), view.SortOrder);
    }

    private static Error Invalid(string message) => new("Workflow.SavedViews.Invalid", message);
}
