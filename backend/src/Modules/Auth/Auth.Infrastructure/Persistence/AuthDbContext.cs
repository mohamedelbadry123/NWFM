using System.Reflection;
using Auth.Application.Common.Interfaces;
using Auth.Domain.Entities;
using Auth.Domain.Entities.Lookups;
using Auth.Infrastructure.Identity;
using Auth.Infrastructure.Persistence.Configurations;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Identity.EntityFrameworkCore;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using NWFM.Shared.Abstractions;

namespace Auth.Infrastructure.Persistence;

public class AuthDbContext : IdentityDbContext<ApplicationUser, ApplicationRole, Guid,
    IdentityUserClaim<Guid>, IdentityUserRole<Guid>, IdentityUserLogin<Guid>,
    IdentityRoleClaim<Guid>, IdentityUserToken<Guid>>, IAuthDbContext
{
    private readonly ICurrentTenant? _tenant;
    public AuthDbContext(DbContextOptions<AuthDbContext> options, ICurrentTenant? tenant = null) : base(options) => _tenant = tenant;
    public Guid OrganizationId => _tenant?.OrganizationId ?? Guid.Empty;

    public DbSet<UserRefreshToken> UserRefreshTokens => Set<UserRefreshToken>();
    public DbSet<SsoAuthorizationCode> SsoAuthorizationCodes => Set<SsoAuthorizationCode>();
    public DbSet<Permission> Permissions => Set<Permission>();
    public DbSet<RolePermission> RolePermissions => Set<RolePermission>();
    public DbSet<OrgScope> OrgScopes => Set<OrgScope>();
    public DbSet<Team> Teams => Set<Team>();
    public DbSet<WorkflowStatusLookup> WorkflowStatuses => Set<WorkflowStatusLookup>();
    public DbSet<Department> Departments => Set<Department>();
    public DbSet<FieldActivityType> FieldActivityTypes => Set<FieldActivityType>();
    public DbSet<FieldActivityTypeSource> FieldActivityTypeSources => Set<FieldActivityTypeSource>();
    public DbSet<ActivitySource> ActivitySources => Set<ActivitySource>();
    public DbSet<Cluster> Clusters => Set<Cluster>();
    public DbSet<Cbu> Cbus => Set<Cbu>();
    public DbSet<Branch> Branches => Set<Branch>();
    public DbSet<OperationArea> OperationAreas => Set<OperationArea>();

    public async Task<bool> TryCreateWorkflowStatusAsync(WorkflowStatusLookup status, CancellationToken ct)
    {
        if (status.OrganizationId != OrganizationId || OrganizationId == Guid.Empty) throw new InvalidOperationException("Status tenant mismatch.");
        if (await WorkflowStatuses.AnyAsync(x => x.Category == status.Category && x.Code == status.Code, ct))
            return false;

        WorkflowStatuses.Add(status);
        try
        {
            await SaveChangesAsync(ct);
            return true;
        }
        catch (DbUpdateException ex) when (ex.InnerException is SqlException sql &&
            sql.Errors.Cast<SqlError>().Any(error => IsWorkflowStatusCodeConflict(error.Number, error.Message)))
        {
            Entry(status).State = EntityState.Detached;
            return false;
        }
    }

    internal static bool IsWorkflowStatusCodeConflict(int number, string message) =>
        number is 2601 or 2627 && message.Contains($"'{WorkflowStatusLookupConfiguration.CategoryCodeIndex}'", StringComparison.Ordinal);

    protected override void OnModelCreating(ModelBuilder builder)
    {
        base.OnModelCreating(builder);
        builder.HasDefaultSchema("Auth");

        builder.Entity<ApplicationUser>(b => b.ToTable("Users"));
        builder.Entity<ApplicationRole>(b => b.ToTable("Roles"));
        builder.Entity<IdentityUserRole<Guid>>(b => b.ToTable("UserRoles"));
        builder.Entity<IdentityUserClaim<Guid>>(b => b.ToTable("UserClaims"));
        builder.Entity<IdentityRoleClaim<Guid>>(b => b.ToTable("RoleClaims"));
        builder.Entity<IdentityUserLogin<Guid>>(b => b.ToTable("UserLogins"));
        builder.Entity<IdentityUserToken<Guid>>(b => b.ToTable("UserTokens"));

        builder.ApplyConfigurationsFromAssembly(Assembly.GetExecutingAssembly());
        builder.Entity<WorkflowStatusLookup>().HasQueryFilter(s => s.OrganizationId == OrganizationId);
    }
}
