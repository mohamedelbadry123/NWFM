namespace Workflow.Infrastructure.Persistence.Repositories;

using Microsoft.EntityFrameworkCore;
using Workflow.Domain.Entities;
using Workflow.Domain.Enums;
using Workflow.Domain.Repositories;

internal sealed class WorkItemRepository : IWorkItemRepository
{
    private readonly WorkflowDbContext _db;

    public WorkItemRepository(WorkflowDbContext db) => _db = db;

    public Task<WorkItem?> GetByIdAsync(Guid id, CancellationToken cancellationToken = default)
        => _db.WorkItems.FirstOrDefaultAsync(w => w.Id == id, cancellationToken);

    public async Task<IReadOnlyList<WorkItem>> GetPendingForOrganizationAsync(
        Guid organizationId, CancellationToken cancellationToken = default)
    {
        return await _db.WorkItems
            .Where(w => w.OrganizationId == organizationId
                     && w.Status == WorkItemStatus.Pending)
            .OrderBy(w => w.CreatedAt)
            .ToListAsync(cancellationToken);
    }

    public async Task<IReadOnlyList<WorkItem>> GetOverdueForOrganizationAsync(
        Guid organizationId, DateTime asOfUtc, CancellationToken cancellationToken = default)
    {
        return await _db.WorkItems
            .Where(w => w.OrganizationId == organizationId
                     && w.DueAt != null
                     && w.DueAt < asOfUtc
                     && (w.Status == WorkItemStatus.Pending || w.Status == WorkItemStatus.Claimed))
            .OrderBy(w => w.DueAt)
            .ToListAsync(cancellationToken);
    }

    public async Task<IReadOnlyList<WorkItem>> GetByClaimedUserAsync(
        Guid organizationId, Guid userId, CancellationToken cancellationToken = default)
    {
        return await _db.WorkItems
            .Where(w => w.OrganizationId == organizationId
                     && w.ClaimedByUserId == userId
                     && w.Status == WorkItemStatus.Claimed)
            .OrderBy(w => w.ClaimedAt)
            .ToListAsync(cancellationToken);
    }

    public async Task<IReadOnlyList<WorkItem>> GetByInstanceIdAsync(
        Guid workflowInstanceId, CancellationToken cancellationToken = default)
    {
        return await _db.WorkItems
            .Where(w => w.WorkflowInstanceId == workflowInstanceId)
            .OrderBy(w => w.CreatedAt)
            .ToListAsync(cancellationToken);
    }

    public async Task<IReadOnlyList<WorkItem>> GetByInstanceIdForSuperAdminAsync(
        Guid workflowInstanceId, CancellationToken cancellationToken = default)
    {
        // IgnoreQueryFilters: SuperAdmin history joins work-item comments across tenants.
        return await _db.WorkItems
            
            .Where(w => w.WorkflowInstanceId == workflowInstanceId)
            .OrderBy(w => w.CreatedAt)
            .ToListAsync(cancellationToken);
    }

    public async Task<IReadOnlyList<WorkItem>> GetOverdueForReminderAsync(
        DateTime asOfUtc, int take, CancellationToken cancellationToken = default)
    {
        return await _db.WorkItems
            .Where(w => w.DueAt != null
                     && w.DueAt < asOfUtc
                     && (w.Status == WorkItemStatus.Pending || w.Status == WorkItemStatus.Claimed))
            .OrderBy(w => w.DueAt)
            .Take(take)
            .ToListAsync(cancellationToken);
    }

    public Task<int> CountOpenClaimedByUserAsync(
        Guid organizationId, Guid userId, CancellationToken cancellationToken = default)
        => _db.WorkItems.CountAsync(
            w => w.OrganizationId == organizationId
                 && w.ClaimedByUserId == userId
                 && w.Status == WorkItemStatus.Claimed,
            cancellationToken);

    public async Task<DateTime?> GetLastClaimedAtByUserAsync(
        Guid organizationId, Guid userId, CancellationToken cancellationToken = default)
    {
        return await _db.WorkItems
            .Where(w => w.OrganizationId == organizationId
                     && w.ClaimedByUserId == userId
                     && w.ClaimedAt != null)
            .OrderByDescending(w => w.ClaimedAt)
            .Select(w => w.ClaimedAt)
            .FirstOrDefaultAsync(cancellationToken);
    }

    public async Task<(int Open, int Overdue, int CompletedToday)> GetWorkloadTotalsAsync(
        Guid organizationId, DateTime asOfUtc, DateTime todayStartUtc, CancellationToken cancellationToken = default)
    {
        var open = await _db.WorkItems.CountAsync(
            w => w.OrganizationId == organizationId
                 && (w.Status == WorkItemStatus.Pending || w.Status == WorkItemStatus.Claimed),
            cancellationToken);

        var overdue = await _db.WorkItems.CountAsync(
            w => w.OrganizationId == organizationId
                 && (w.Status == WorkItemStatus.Pending || w.Status == WorkItemStatus.Claimed)
                 && w.DueAt != null
                 && w.DueAt < asOfUtc,
            cancellationToken);

        var completedToday = await _db.WorkItems.CountAsync(
            w => w.OrganizationId == organizationId
                 && w.Status == WorkItemStatus.Completed
                 && w.CompletedAt != null
                 && w.CompletedAt >= todayStartUtc,
            cancellationToken);

        return (open, overdue, completedToday);
    }

    public async Task AddAsync(WorkItem workItem, CancellationToken cancellationToken = default)
    {
        await _db.WorkItems.AddAsync(workItem, cancellationToken);
        await _db.SaveChangesAsync(cancellationToken);
    }

    public Task SaveChangesAsync(CancellationToken cancellationToken = default)
        => _db.SaveChangesAsync(cancellationToken);

    public async Task<bool> TryClaimAsync(
        Guid workItemId,
        Guid organizationId,
        Guid userId,
        DateTime now,
        CancellationToken cancellationToken = default)
    {
        var item = await _db.WorkItems
            .FirstOrDefaultAsync(w => w.Id == workItemId && w.OrganizationId == organizationId, cancellationToken);

        if (item is null || item.Status != WorkItemStatus.Pending)
            return false;

        try
        {
            item.Claim(userId, now);
            await _db.SaveChangesAsync(cancellationToken);
            return true;
        }
        catch (DbUpdateConcurrencyException)
        {
            return false;
        }
    }
}
