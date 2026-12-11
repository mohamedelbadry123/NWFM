using Microsoft.EntityFrameworkCore;
using NWFM.Shared.Integration.Workflow;
using Tasks.Infrastructure.Persistence;

namespace Tasks.Infrastructure;

internal sealed class WorkflowTaskTypeCatalog(TasksDbContext db) : IWorkflowTaskTypeCatalog
{
    public async Task<IReadOnlyList<WorkflowLookupItem>> ListAsync(CancellationToken ct) =>
        await db.TaskTypes.AsNoTracking().Where(t => t.IsActive).OrderBy(t => t.NameEn)
            .Select(t => new WorkflowLookupItem(t.Id, t.Code, t.NameEn, t.NameAr, null)).ToListAsync(ct);

    public Task<bool> IsActiveAsync(Guid id, CancellationToken ct) => db.TaskTypes.AnyAsync(t => t.Id == id && t.IsActive, ct);

    public async Task<IReadOnlyList<Guid>> FormIdsAsync(Guid id, CancellationToken ct)
    {
        var type = await db.TaskTypes.AsNoTracking().Include(t => t.Forms)
            .SingleOrDefaultAsync(t => t.Id == id && t.IsActive, ct);
        return type?.FormIds ?? [];
    }

    public async Task<IReadOnlyList<WorkflowTaskTypeInfo>> DescribeAsync(IReadOnlyCollection<Guid> ids, CancellationToken ct)
    {
        if (ids.Count == 0) return [];
        var wanted = ids.Distinct().ToList();
        return await db.TaskTypes.AsNoTracking().Where(t => wanted.Contains(t.Id))
            .Select(t => new WorkflowTaskTypeInfo(t.Id, t.Code, t.NameEn, t.NameAr, t.DescriptionEn, t.DescriptionAr, t.IsActive))
            .ToListAsync(ct);
    }
}
