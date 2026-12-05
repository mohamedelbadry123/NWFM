using Auth.Application.Lookups.Commands.CreateLookup;
using Auth.Application.Lookups.Commands.SetLookupStatus;
using Auth.Application.Lookups.Commands.UpdateLookup;
using Auth.Domain.Entities.Lookups;
using Auth.Infrastructure.Persistence;
using Auth.Infrastructure.Persistence.Migrations;
using Auth.Infrastructure.Services;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Moq;
using NWFM.Shared.Abstractions;
using NWFM.Shared.Caching;
using NWFM.Tests.Infrastructure;
using NWFM.Tests.Modules.Workflow;

namespace NWFM.Tests.Organization;

public sealed class TenantWorkflowStatusTests
{
    [Fact]
    public async Task SameCodesHaveIndependentLabelsPermissionsAndActivation()
    {
        var options = new DbContextOptionsBuilder<AuthDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options;
        var firstTenant = Guid.NewGuid();
        var otherTenant = Guid.NewGuid();
        await using var first = new AuthDbContext(options, Mock.Of<ICurrentTenant>(t => t.OrganizationId == firstTenant));
        await using var other = new AuthDbContext(options, Mock.Of<ICurrentTenant>(t => t.OrganizationId == otherTenant));
        var cache = Mock.Of<ICacheService>();
        var request = new CreateLookupCommand { LookupType = WorkflowStatusLookup.Activity, Code = "CUSTOM", NameEn = "First", NameAr = "الأول" };
        var a = (await new CreateLookupCommandHandler(first, cache).Handle(request, default)).Value!;
        var b = (await new CreateLookupCommandHandler(other, cache).Handle(request with { NameEn = "Other" }, default)).Value!;
        Assert.NotEqual(a.Id, b.Id);
        var edit = new UpdateLookupCommand { LookupType = request.LookupType, Id = a.Id, NameEn = "Forged", NameAr = "تعديل" };
        Assert.True((await new UpdateLookupCommandHandler(other, cache).Handle(edit, default)).IsFailure);
        var retire = new SetLookupStatusCommand { LookupType = request.LookupType, Id = a.Id, IsActive = false };
        Assert.True((await new SetLookupStatusCommandHandler(other, cache).Handle(retire, default)).IsFailure);
        Assert.True((await new SetLookupStatusCommandHandler(first, cache).Handle(retire, default)).IsSuccess);
        Assert.Empty(await new WorkflowReferenceData(first).ListAsync(request.LookupType, null, default));
        Assert.Equal("Other", Assert.Single(await new WorkflowReferenceData(other).ListAsync(request.LookupType, null, default)).NameEn);
    }

    [MappingSqlFact]
    public async Task MigrationBackfillsBoundOwnerAndSeedsOnceWithoutChangingCustomRows()
    {
        await using var sql = await OwnedLocalDb.CreateAsync();
        var tenantId = Guid.NewGuid();
        var existing = Guid.NewGuid();
        var options = new DbContextOptionsBuilder<AuthDbContext>().UseSqlServer(sql.ConnectionString).Options;
        await using var db = new AuthDbContext(options, Mock.Of<ICurrentTenant>(t => t.OrganizationId == tenantId));
        var migrator = db.GetService<IMigrator>();
        await migrator.MigrateAsync("20261126154124_WorkflowStatusLookups");
        await db.Database.ExecuteSqlRawAsync("CREATE SCHEMA Tenancy");
        await db.Database.ExecuteSqlRawAsync("CREATE TABLE Tenancy.DeploymentBoundary(SingletonId int primary key, TenantId uniqueidentifier not null)");
        await db.Database.ExecuteSqlInterpolatedAsync($"INSERT Tenancy.DeploymentBoundary VALUES (1,{tenantId})");
        await db.Database.ExecuteSqlInterpolatedAsync($"INSERT Auth.LKP_WORKFLOW_STATUS (Id,Category,Code,NameEn,NameAr,IsActive,CreatedAt,UpdatedAt) VALUES ({existing},N'ActivityStatus',N'NEW',N'Custom',N'مخصص',0,SYSUTCDATETIME(),SYSUTCDATETIME())");
        await migrator.MigrateAsync();
        await db.Database.ExecuteSqlRawAsync(TenantWorkflowStatusCatalog.SeedBoundTenant);
        var rows = await db.WorkflowStatuses.AsNoTracking().ToListAsync();
        Assert.Equal(13, rows.Count);
        var legacy = Assert.Single(rows, r => r.Id == existing);
        Assert.False(legacy.IsActive);
        Assert.Equal("Custom", legacy.NameEn);
        Assert.All(rows, r => Assert.Equal(tenantId, r.OrganizationId));
    }
}
