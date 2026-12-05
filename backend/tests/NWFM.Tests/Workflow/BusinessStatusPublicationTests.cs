using System.Text.Json;
using FluentAssertions;
using Moq;
using NWFM.Shared.Integration.Workflow;
using Workflow.Application.Integrations;
using Workflow.Domain.Entities;
using Workflow.Domain.Enums;
using Workflow.Infrastructure.Services;

namespace NWFM.Tests.Modules.Workflow;

public sealed class BusinessStatusPublicationTests
{
    private readonly WorkflowVersion version = WorkflowVersion.CreateDraft(Guid.NewGuid(), 1, Guid.NewGuid(), DateTime.UtcNow);
    private readonly WorkflowLookupItem active = new(Guid.NewGuid(), "IN_PROGRESS", "In progress", "قيد التنفيذ");
    private readonly Mock<IWorkflowReferenceData> references = new(MockBehavior.Strict);

    private static WorkflowWorkspaceDefinition Settings(string json) =>
        WorkflowWorkspaceDefinition.Read(json)!;

    [Fact]
    public async Task PublishedVersionRetainsItsBindingsAfterRenamesAndRetirement()
    {
        var settings = Settings("""{"kind":"Main","activityStatusCode":"IN_PROGRESS"}""");
        references.Setup(r => r.ListAsync("ActivityStatus", null, default)).ReturnsAsync([active]);
        var check = await BusinessStatusPublication.CompileAsync(version, settings, references.Object, default);
        check.Errors.Should().BeEmpty();
        var pinned = JsonSerializer.Serialize(check.Snapshot, IntegrationJson.Options);
        version.PinBusinessStatuses(pinned);
        version.Publish(Guid.NewGuid(), DateTime.UtcNow);
        var next = WorkflowVersion.CreateDraft(version.WorkflowDefinitionId, 2, Guid.NewGuid(), DateTime.UtcNow);
        for (var i = 0; i < 4; i++)
        {
            references.Setup(r => r.ListAsync("ActivityStatus", null, default)).ReturnsAsync([active with { NameEn = "Revised " + i }]);
            var revised = await BusinessStatusPublication.CompileAsync(next, settings, references.Object, default);
            revised.Snapshot!.Catalog["ActivityStatus"].Single().NameEn.Should().Be("Revised " + i);
        }
        references.Setup(r => r.ListAsync("ActivityStatus", null, default)).ReturnsAsync([]);
        (await BusinessStatusPublication.CompileAsync(next, settings, references.Object, default)).Errors.Should().ContainSingle();
        version.PublishedBusinessStatusesJson.Should().Be(pinned);
        JsonSerializer.Deserialize<PublishedBusinessStatuses>(pinned, IntegrationJson.Options)!.Catalog["ActivityStatus"].Single().Should().Be(active);
        var change = () => version.PinBusinessStatuses(null);
        change.Should().Throw<InvalidOperationException>();
    }

    [Theory]
    [InlineData("""{"schemaVersion":1,"joins":{"join":{"otherwise":"Set"}}}""")]
    [InlineData("""{"schemaVersion":1,"joins":{"join":{"otherwise":"Keep","outcomes":[{"outcome":"IN_PROGRESS","activityStatusCode":"IN_PROGRESS"},{"outcome":"IN_PROGRESS","activityStatusCode":"IN_PROGRESS"}]}}}""")]
    [InlineData("""{"schemaVersion":1,"transitions":{"removed":{"activityStatusCode":"IN_PROGRESS"}}}""")]
    [InlineData("""{"schemaVersion":2}""")]
    public async Task PublicationRejectsBrokenTransitionsAndAmbiguousOrUncoveredJoins(string rules)
    {
        var join = ActivityDefinition.Create(version.Id, "join", ActivityType.JoinGateway, "Join", DateTime.UtcNow);
        var candidate = version.CopyForValidation("", null, null, [join], [], []);
        references.Setup(r => r.ListAsync("ActivityStatus", null, default)).ReturnsAsync([active]);
        var check = await BusinessStatusPublication.CompileAsync(candidate, Settings("{\"kind\":\"Main\",\"businessStatusRules\":" + rules + "}"), references.Object, default);
        check.Errors.Should().NotBeEmpty();
        check.Snapshot.Should().BeNull();
    }

    [Fact]
    public async Task ABranchProposalNeedsAJoinDecisionWithOrderedOutcomesAndFallback()
    {
        const string workspace = """{"kind":"Child","designerVersion":4}""";
        ActivityDefinition Node(string key, ActivityType type, string? config = null) =>
            ActivityDefinition.Create(version.Id, key, type, key, DateTime.UtcNow, configurationJson: config);
        var fork = Node("fork", ActivityType.ParallelGateway, """{"routing":{"joinNodeKey":"join"}}""");
        var step = Node("check", ActivityType.UserTask);
        var join = Node("join", ActivityType.JoinGateway);
        var enter = WorkflowTransition.Create(version.Id, fork.Id, step.Id, "enter", 0, DateTime.UtcNow);
        var finish = WorkflowTransition.Create(version.Id, step.Id, join.Id, "finish", 0, DateTime.UtcNow);
        var candidate = version.CopyForValidation("", null, workspace, [fork, step, join], [enter, finish], []);
        var rules = new BusinessStatusRules(1, new() { ["enter"] = new(active.Code, null) }, null);
        var settings = Settings(workspace) with { BusinessStatusRules = JsonSerializer.SerializeToElement(rules, IntegrationJson.Options) };
        references.Setup(r => r.ListAsync("ActivityStatus", null, default)).ReturnsAsync([active]);
        var check = await BusinessStatusPublication.CompileAsync(candidate, settings, references.Object, default);
        check.Errors.Should().BeEmpty();
        BusinessStatusPublication.ValidateParallelRegions(candidate, check.Snapshot, [], check.Errors);
        check.Errors.Should().ContainSingle(i => i.Code == "BUSINESS_STATUS_JOIN_REQUIRED" && i.NodeKey == "join");

        rules = rules with { Joins = new() { ["join"] = new([new(active.Code, active.Code)], "Keep", null) } };
        check = await BusinessStatusPublication.CompileAsync(candidate, settings with { BusinessStatusRules = JsonSerializer.SerializeToElement(rules, IntegrationJson.Options) }, references.Object, default);
        BusinessStatusPublication.ValidateParallelRegions(candidate, check.Snapshot, [], check.Errors);
        check.Errors.Should().BeEmpty();
        check.Snapshot!.Rules!.Joins!["join"].Outcomes![0].Outcome.Should().Be(active.Code);
    }

    [Fact]
    public async Task LegacyDefinitionNeedsNoCatalogOrSyntheticDefaults()
    {
        var check = await BusinessStatusPublication.CompileAsync(version, Settings("""{"kind":"Main"}"""), references.Object, default);
        check.Errors.Should().BeEmpty();
        check.Snapshot.Should().BeNull();
        references.VerifyNoOtherCalls();
    }
}
