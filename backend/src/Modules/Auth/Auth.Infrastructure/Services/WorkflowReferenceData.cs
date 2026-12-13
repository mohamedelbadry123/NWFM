using Auth.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using NWFM.Shared.Integration.Workflow;

namespace Auth.Infrastructure.Services;

internal sealed class WorkflowReferenceData(AuthDbContext db) : IWorkflowReferenceData
{
    public async Task<IReadOnlyList<WorkflowLookupItem>> ListAsync(string kind, string? parentCode, CancellationToken ct)
    {
        IQueryable<WorkflowLookupItem> query = kind switch
        {
            "ActivityStatus" or "TaskTypeStatus" or "StepStatus" => db.WorkflowStatuses
                .Where(x => x.Category == kind && x.IsActive)
                .Select(x => new WorkflowLookupItem(x.Id, x.Code, x.NameEn, x.NameAr, null)),
            "departments" => db.Departments.Where(x => x.IsActive).Select(x => new WorkflowLookupItem(x.Id, x.Code, x.NameEn, x.NameAr, null)),
            // Activity types belong to no department, so a department passed as the parent narrows nothing.
            "field-activity-types" => db.FieldActivityTypes.Where(x => x.IsActive)
                .Select(x => new WorkflowLookupItem(x.Id, x.Code, x.NameEn, x.NameAr, null)),
            _ => throw new ArgumentException("Unknown workflow lookup.", nameof(kind))
        };
        var rows = await query.ToListAsync(ct);
        return rows.OrderBy(x => x.Code).ToList();
    }

    public Task<string?> GetActivityTypeParametersSchemaAsync(Guid fieldActivityTypeId, CancellationToken ct) =>
        db.FieldActivityTypes.AsNoTracking().Where(t => t.Id == fieldActivityTypeId).Select(t => t.ParametersSchemaJson).FirstOrDefaultAsync(ct);

    public Task<bool> IsValidFieldActivityAsync(string departmentCode, string fieldActivityCode, CancellationToken ct) =>
        db.Departments.AnyAsync(d => d.Code == departmentCode && d.IsActive && db.FieldActivityTypes.Any(f => f.Code == fieldActivityCode && f.IsActive), ct);
}
