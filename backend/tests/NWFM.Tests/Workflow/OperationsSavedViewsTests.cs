namespace NWFM.Tests.Modules.Workflow;

using System.Text.Json;
using FluentAssertions;
using global::Workflow.Application.Workspace;
using global::Workflow.Infrastructure.Persistence;
using global::Workflow.Infrastructure.Services;
using Microsoft.EntityFrameworkCore;
using NWFM.Shared.Abstractions;

/// <summary>
/// Saved tabs on the operations grids belong to the operator who saved them: named in English (and optionally
/// Arabic), limited per grid, holding only the grid's known filters, and invisible to everyone else.
/// </summary>
public sealed class OperationsSavedViewsTests : IDisposable
{
    private const string Fa = "field-activities";
    private static readonly Tenant Organization = new(Guid.NewGuid());
    private readonly WorkflowDbContext _db = new(new DbContextOptionsBuilder<WorkflowDbContext>()
        .UseInMemoryDatabase($"SavedViews_{Guid.NewGuid()}").Options, Organization);
    private readonly OperationsSavedViews _views;
    private readonly Guid _me = Guid.NewGuid();
    private readonly Guid _someoneElse = Guid.NewGuid();

    public OperationsSavedViewsTests() => _views = new OperationsSavedViews(_db, Organization);

    public void Dispose() => _db.Dispose();

    private static JsonElement Filter(string json) => JsonDocument.Parse(json).RootElement.Clone();

    private Task<NWFM.Shared.Results.Result<OperationsSavedViewDto>> SaveAsync(string name, string filter = """{"status":"active"}""",
        string page = Fa, Guid? actor = null, string? nameAr = null) =>
        _views.CreateAsync(new OperationsSavedViewInput(page, name, nameAr, Filter(filter)), actor ?? _me, default);

    [Fact]
    public async Task ATab_KeepsItsNames_Filters_AndOrder_ForItsOwnerOnly()
    {
        var urgent = (await SaveAsync(" Urgent leaks ", """{"status":"active","priority":"URGENT","activityTypeCode":"LEAK","started":{"preset":"last7"}}""",
            nameAr: "تسربات عاجلة")).Value;
        var mine = (await SaveAsync("Mine", """{"mine":true}""")).Value;
        (await SaveAsync("Overdue tasks", """{"status":"open","due":{"preset":"overdue"}}""", page: "tasks")).IsSuccess.Should().BeTrue();

        urgent.NameEn.Should().Be("Urgent leaks");
        urgent.NameAr.Should().Be("تسربات عاجلة");
        urgent.Filter.GetProperty("started").GetProperty("preset").GetString().Should().Be("last7");
        var list = (await _views.ListAsync(Fa, _me, default)).Value;
        list.Select(v => v.Id).Should().Equal(urgent.Id, mine.Id);
        (await _views.ListAsync("tasks", _me, default)).Value.Should().ContainSingle();
        (await _views.ListAsync(Fa, _someoneElse, default)).Value.Should().BeEmpty();

        (await _views.ReorderAsync(Fa, [mine.Id, urgent.Id], _me, default)).IsSuccess.Should().BeTrue();
        (await _views.ListAsync(Fa, _me, default)).Value.Select(v => v.Id).Should().Equal(mine.Id, urgent.Id);
        (await _views.ReorderAsync(Fa, [mine.Id], _me, default)).IsFailure.Should().BeTrue();

        (await _views.RenameAsync(mine.Id, "My work", null, _me, default)).IsSuccess.Should().BeTrue();
        (await _views.UpdateFilterAsync(mine.Id, Filter("""{"mine":true,"status":"all"}"""), _me, default)).IsSuccess.Should().BeTrue();
        var renamed = (await _views.ListAsync(Fa, _me, default)).Value.First();
        renamed.NameEn.Should().Be("My work");
        renamed.Filter.GetProperty("status").GetString().Should().Be("all");

        (await _views.DeleteAsync(urgent.Id, _me, default)).IsSuccess.Should().BeTrue();
        (await _views.ListAsync(Fa, _me, default)).Value.Should().ContainSingle();
    }

    [Fact]
    public async Task SomeoneElsesTab_ReadsAsNotFound()
    {
        var mine = (await SaveAsync("Mine")).Value;

        (await _views.RenameAsync(mine.Id, "Taken", null, _someoneElse, default)).Error.Message.Should().Be("View not found.");
        (await _views.UpdateFilterAsync(mine.Id, Filter("{}"), _someoneElse, default)).Error.Message.Should().Be("View not found.");
        (await _views.DeleteAsync(mine.Id, _someoneElse, default)).Error.Message.Should().Be("View not found.");
        (await _views.ReorderAsync(Fa, [mine.Id], _someoneElse, default)).IsFailure.Should().BeTrue();
        (await _views.ListAsync(Fa, _me, default)).Value.Single().NameEn.Should().Be("Mine");
    }

    [Fact]
    public async Task Names_AreRequired_Unique_AndShort()
    {
        (await SaveAsync("  ")).IsFailure.Should().BeTrue();
        (await SaveAsync(new string('x', 61))).IsFailure.Should().BeTrue();
        (await SaveAsync("Same")).IsSuccess.Should().BeTrue();
        (await SaveAsync("same")).Error.Message.Should().Be("You already have a tab with this name.");
        (await SaveAsync("Same", page: "tasks")).IsSuccess.Should().BeTrue();
        (await SaveAsync("Same", actor: _someoneElse)).IsSuccess.Should().BeTrue();

        var other = (await SaveAsync("Other")).Value;
        (await _views.RenameAsync(other.Id, "SAME", null, _me, default)).IsFailure.Should().BeTrue();
        (await _views.RenameAsync(other.Id, "Other", "أخرى", _me, default)).IsSuccess.Should().BeTrue();
    }

    [Fact]
    public async Task EachGrid_HoldsAtMostTwentyTabs()
    {
        for (var i = 0; i < IOperationsSavedViews.MaxPerPage; i++)
            (await SaveAsync($"Tab {i}")).IsSuccess.Should().BeTrue();

        (await SaveAsync("One too many")).Error.Message.Should().Contain("up to 20");
        (await SaveAsync("Still fine", page: "tasks")).IsSuccess.Should().BeTrue();
    }

    [Theory]
    [InlineData("[]")]
    [InlineData("""{"departmentCode":"10"}""")]
    [InlineData("""{"status":{"nested":true}}""")]
    [InlineData("""{"started":{"preset":"last7","extra":1}}""")]
    [InlineData("""{"due":{"preset":"overdue"}}""")]
    public async Task Filters_OutsideTheGridsShape_AreRefused(string filter)
    {
        (await SaveAsync("Bad", filter)).IsFailure.Should().BeTrue();
        (await _views.ListAsync(Fa, _me, default)).Value.Should().BeEmpty();
    }

    [Fact]
    public async Task UnknownGrids_AreRefused()
    {
        (await SaveAsync("Nowhere", page: "dashboard")).IsFailure.Should().BeTrue();
        (await _views.ListAsync("dashboard", _me, default)).IsFailure.Should().BeTrue();
    }

    private sealed record Tenant(Guid OrganizationId) : ICurrentTenant;
}
