using NWFM.Shared.Domain;
using NWFM.Shared.Exceptions;

namespace Auth.Domain.Entities.Lookups;

public sealed class WorkflowStatusLookup : Entity
{
    public const string Activity = "ActivityStatus";
    public const string TaskType = "TaskTypeStatus";
    public const string Step = "StepStatus";

    private WorkflowStatusLookup() { }

    public Guid OrganizationId { get; private set; }
    public string Category { get; private set; } = default!;
    public string Code { get; private set; } = default!;
    public string NameEn { get; private set; } = default!;
    public string NameAr { get; private set; } = default!;
    public bool IsActive { get; private set; } = true;

    public static bool Supports(string category) => category is Activity or TaskType or Step;

    public static WorkflowStatusLookup Create(Guid organizationId, string category, string code, string nameEn, string nameAr)
    {
        if (organizationId == Guid.Empty) throw new DomainException("A status requires an organization.");
        if (!Supports(category) || string.IsNullOrWhiteSpace(code))
            throw new DomainException("A supported status category and code are required.");

        var status = new WorkflowStatusLookup { OrganizationId = organizationId, Category = category, Code = code.Trim() };
        status.Update(nameEn, nameAr);
        return status;
    }

    public void Update(string nameEn, string nameAr)
    {
        if (string.IsNullOrWhiteSpace(nameEn) || string.IsNullOrWhiteSpace(nameAr))
            throw new DomainException("Both English and Arabic status names are required.");

        NameEn = nameEn.Trim();
        NameAr = nameAr.Trim();
        SetUpdated(DateTime.UtcNow);
    }

    public void SetActive(bool isActive)
    {
        IsActive = isActive;
        SetUpdated(DateTime.UtcNow);
    }
}
