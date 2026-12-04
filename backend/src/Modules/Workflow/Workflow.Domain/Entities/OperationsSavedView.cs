using NWFM.Shared.Domain;
using NWFM.Shared.MultiTenancy;

namespace Workflow.Domain.Entities;

/// <summary>
/// A tab an operator saved on one of the operations grids: a name in English (and optionally Arabic) over the
/// grid's filters. Views are private: only their owner lists, changes or deletes them.
/// </summary>
public sealed class OperationsSavedView : Entity, ITenantAware
{
    public const string FieldActivitiesPage = "field-activities";
    public const string TasksPage = "tasks";
    public const int NameMaxLength = 60;
    public const int FilterMaxLength = 4000;

    private OperationsSavedView() { }

    public Guid OrganizationId { get; private set; }
    public Guid OwnerUserId { get; private set; }
    public string Page { get; private set; } = "";
    public string NameEn { get; private set; } = "";
    public string? NameAr { get; private set; }
    /// <summary>The grid's filters as a JSON object; the service checks its shape before it is stored.</summary>
    public string FilterJson { get; private set; } = "{}";
    public int SortOrder { get; private set; }

    public static OperationsSavedView Create(Guid organizationId, Guid ownerUserId, string page, string nameEn, string? nameAr,
        string filterJson, int sortOrder)
    {
        var now = DateTime.UtcNow;
        return new OperationsSavedView
        {
            Id = Guid.NewGuid(),
            OrganizationId = organizationId,
            OwnerUserId = ownerUserId,
            Page = page,
            NameEn = nameEn,
            NameAr = nameAr,
            FilterJson = filterJson,
            SortOrder = sortOrder,
            CreatedAt = now,
            UpdatedAt = now,
        };
    }

    public void Rename(string nameEn, string? nameAr)
    {
        NameEn = nameEn;
        NameAr = nameAr;
        SetUpdated(DateTime.UtcNow);
    }

    public void SetFilter(string filterJson)
    {
        FilterJson = filterJson;
        SetUpdated(DateTime.UtcNow);
    }

    public void MoveTo(int sortOrder)
    {
        if (SortOrder == sortOrder) return;
        SortOrder = sortOrder;
        SetUpdated(DateTime.UtcNow);
    }
}
