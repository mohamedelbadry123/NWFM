using Auth.Domain.Entities;
using Auth.Domain.Entities.Lookups;
using Microsoft.EntityFrameworkCore;

namespace Auth.Application.Common.Interfaces;

public interface IAuthDbContext
{
    Guid OrganizationId { get; }
    DbSet<Permission> Permissions { get; }
    DbSet<RolePermission> RolePermissions { get; }
    DbSet<OrgScope> OrgScopes { get; }
    DbSet<Team> Teams { get; }
    DbSet<WorkflowStatusLookup> WorkflowStatuses { get; }
    DbSet<Department> Departments { get; }
    DbSet<FieldActivityType> FieldActivityTypes { get; }
    DbSet<FieldActivityTypeSource> FieldActivityTypeSources { get; }
    DbSet<ActivitySource> ActivitySources { get; }
    DbSet<Cluster> Clusters { get; }
    DbSet<Cbu> Cbus { get; }
    DbSet<Branch> Branches { get; }
    DbSet<OperationArea> OperationAreas { get; }
    Task<bool> TryCreateWorkflowStatusAsync(WorkflowStatusLookup status, CancellationToken ct);
    Task<int> SaveChangesAsync(CancellationToken ct = default);
}
