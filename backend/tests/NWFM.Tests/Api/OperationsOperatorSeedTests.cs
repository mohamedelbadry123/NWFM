namespace NWFM.Tests.Api;

using Auth.Infrastructure.Identity;
using Auth.Infrastructure.Persistence;
using FluentAssertions;
using global::Workflow.Domain.Entities;
using global::Workflow.Domain.Enums;
using global::Workflow.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using NWFM.Api.Services;
using NWFM.Shared.Abstractions;

public sealed class OperationsOperatorSeedTests
{
    private sealed record Tenant(Guid OrganizationId) : ICurrentTenant;

    [Fact]
    public async Task TheSeededOperatorJoinsOnlyTheSeededGroups_AndRepeatingTheSeedChangesNothing()
    {
        var tenant = new Tenant(Guid.NewGuid());
        var now = DateTime.UtcNow;
        var auth = new AuthDbContext(new DbContextOptionsBuilder<AuthDbContext>().UseInMemoryDatabase("ops-seed-auth-" + Guid.NewGuid()).Options);
        var db = new WorkflowDbContext(new DbContextOptionsBuilder<WorkflowDbContext>().UseInMemoryDatabase("ops-seed-wf-" + Guid.NewGuid()).Options, tenant);
        var operatorAccount = new ApplicationUser { Id = Guid.NewGuid(), UserName = OperationsOperatorSeed.UserName };
        auth.Users.Add(operatorAccount);
        await auth.SaveChangesAsync();
        var seeded = WorkflowAssignmentGroup.Create(tenant.OrganizationId, "REVIEWERS", "Reviewers", AssignmentStrategy.RoundRobin, now);
        var custom = WorkflowAssignmentGroup.Create(tenant.OrganizationId, "FIELD-OPS", "Created by an administrator", AssignmentStrategy.Manual, now);
        db.AssignmentGroups.AddRange(seeded, custom);
        await db.SaveChangesAsync();
        await using var services = new ServiceCollection()
            .AddSingleton(auth).AddSingleton(db).AddSingleton<ICurrentTenant>(tenant).BuildServiceProvider();

        await OperationsOperatorSeed.InitializeAsync(services);
        await OperationsOperatorSeed.InitializeAsync(services);

        var participant = await db.Participants.SingleAsync();
        participant.UserId.Should().Be(operatorAccount.Id);
        participant.Email.Should().Be(OperationsOperatorSeed.UserName);
        var membership = await db.GroupMembers.SingleAsync();
        membership.AssignmentGroupId.Should().Be(seeded.Id);
        membership.ParticipantId.Should().Be(participant.Id);
        membership.CanClaim.Should().BeTrue();
    }

    [Fact]
    public async Task WithoutTheOperatorAccount_NothingIsWritten()
    {
        var tenant = new Tenant(Guid.NewGuid());
        var auth = new AuthDbContext(new DbContextOptionsBuilder<AuthDbContext>().UseInMemoryDatabase("ops-seed-auth-" + Guid.NewGuid()).Options);
        var db = new WorkflowDbContext(new DbContextOptionsBuilder<WorkflowDbContext>().UseInMemoryDatabase("ops-seed-wf-" + Guid.NewGuid()).Options, tenant);
        await using var services = new ServiceCollection()
            .AddSingleton(auth).AddSingleton(db).AddSingleton<ICurrentTenant>(tenant).BuildServiceProvider();

        await OperationsOperatorSeed.InitializeAsync(services);

        (await db.Participants.AnyAsync()).Should().BeFalse();
    }
}
