using Auth.Application.Common.Interfaces;
using Auth.Application.Lookups.Commands.CreateLookup;
using Auth.Application.Lookups.Commands.SetLookupStatus;
using Auth.Application.Lookups.Commands.UpdateLookup;
using Auth.Application.Lookups.Queries;
using Auth.Domain.Entities.Lookups;
using Auth.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Moq;
using NWFM.Shared.Abstractions;
using NWFM.Shared.Caching;

namespace NWFM.Tests.Organization;

public sealed class WorkflowStatusLookupTests
{
    [Theory]
    [InlineData(2601, "'IX_LKP_WORKFLOW_STATUS_Organization_Category_Code'", true)]
    [InlineData(2627, "'IX_LKP_WORKFLOW_STATUS_Organization_Category_Code'", true)]
    [InlineData(1205, "'IX_LKP_WORKFLOW_STATUS_Organization_Category_Code'", false)]
    [InlineData(2601, "'IX_LKP_WORKFLOW_STATUS_Organization_Category_Code_Other'", false)]
    [InlineData(2627, "'PK_LKP_WORKFLOW_STATUS'", false)]
    public void OnlyTheStatusCodeIndexViolationIsADuplicate(int number, string errorDetail, bool expected)
    {
        Assert.Equal(expected, AuthDbContext.IsWorkflowStatusCodeConflict(number, errorDetail));
    }

    [Fact]
    public async Task ReturnsDuplicateWhenAnotherWriterWinsDuringInsertion()
    {
        var db = new Mock<IAuthDbContext>(MockBehavior.Strict);
        db.SetupGet(x => x.OrganizationId).Returns(Guid.NewGuid());
        db.Setup(x => x.TryCreateWorkflowStatusAsync(It.IsAny<WorkflowStatusLookup>(), default)).ReturnsAsync(false);
        var create = new CreateLookupCommandHandler(db.Object, Mock.Of<ICacheService>());
        var request = new CreateLookupCommand { LookupType = WorkflowStatusLookup.Step, Code = "A", NameEn = "A", NameAr = "أ" };
        var result = await create.Handle(request, default);
        Assert.True(result.IsFailure);
        Assert.Equal("Auth.LookupDuplicate", result.Error.Code);
    }

    [Theory]
    [InlineData(WorkflowStatusLookup.Activity, WorkflowStatusLookup.Step)]
    [InlineData(WorkflowStatusLookup.TaskType, WorkflowStatusLookup.Activity)]
    [InlineData(WorkflowStatusLookup.Step, WorkflowStatusLookup.TaskType)]
    public async Task StatusCodesNamesAndActivationAreIndependentByCategory(string category, string other)
    {
        var tenant = Guid.NewGuid();
        await using var db = new AuthDbContext(new DbContextOptionsBuilder<AuthDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options, Mock.Of<ICurrentTenant>(t => t.OrganizationId == tenant));
        var cache = Mock.Of<ICacheService>();
        var create = new CreateLookupCommandHandler(db, cache);
        var update = new UpdateLookupCommandHandler(db, cache);
        var activate = new SetLookupStatusCommandHandler(db, cache);
        var list = new GetLookupsQueryHandler(db);
        var command = new CreateLookupCommand { LookupType = category, Code = "WAIT", NameEn = "Waiting", NameAr = "انتظار" };
        var first = await create.Handle(command, default);
        var second = await create.Handle(command with { LookupType = other }, default);
        Assert.True(first.IsSuccess);
        Assert.True(second.IsSuccess);
        Assert.True((await create.Handle(command, default)).IsFailure);

        var id = first.Value!.Id;
        var edit = new UpdateLookupCommand { LookupType = category, Id = id, NameEn = "On hold", NameAr = "معلق" };
        Assert.True((await update.Handle(edit with { LookupType = other }, default)).IsFailure);
        Assert.True((await update.Handle(edit, default)).IsSuccess);
        var status = new SetLookupStatusCommand { LookupType = category, Id = id, IsActive = false };
        Assert.True((await activate.Handle(status with { LookupType = other }, default)).IsFailure);
        Assert.True((await activate.Handle(status, default)).IsSuccess);
        db.ChangeTracker.Clear();

        var query = new GetLookupsQuery { LookupType = category, SearchTerm = edit.NameAr, IsActive = false };
        var inactive = Assert.Single((await list.Handle(query, default)).Value!.Items);
        Assert.Equal((id, "WAIT", edit.NameEn, edit.NameAr), (inactive.Id, inactive.Code, inactive.NameEn, inactive.NameAr));
        Assert.Empty((await list.Handle(query with { IsActive = true }, default)).Value!.Items);
        var independent = Assert.Single((await list.Handle(new GetLookupsQuery { LookupType = other, IsActive = true }, default)).Value!.Items);
        Assert.Equal(second.Value!.Id, independent.Id);
        Assert.Equal(command.NameAr, independent.NameAr);
        Assert.True((await activate.Handle(status with { IsActive = true }, default)).IsSuccess);
    }
}
