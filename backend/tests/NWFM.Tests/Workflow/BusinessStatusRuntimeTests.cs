namespace NWFM.Tests.Modules.Workflow;

using System.Text.Json;
using FluentAssertions;
using global::Workflow.Application.Integrations;
using global::Workflow.Domain.Entities;
using global::Workflow.Domain.Enums;
using global::Workflow.Infrastructure.Services;
using Microsoft.EntityFrameworkCore;
using NWFM.Shared.Integration.Workflow;

public sealed partial class WorkflowRuntimeEnginePathTests
{
    private static void PinTestStatuses(WorkflowVersion version, Dictionary<string, TransitionStatusEffect> edges,
        Dictionary<string, JoinStatusDecision>? joins = null, Dictionary<string, NodeBusinessStatuses>? nodes = null)
    {
        List<WorkflowLookupItem> Catalog(params string[] codes) => codes.Select(code => new WorkflowLookupItem(Guid.NewGuid(), code, code, code)).ToList();
        var snapshot = new PublishedBusinessStatuses(1, version.Id, "NEW", nodes ?? [], new(1, edges, joins),
            new() { ["ActivityStatus"] = Catalog("NEW", "REVIEW", "CORRECTION"), ["TaskTypeStatus"] = Catalog("PENDING") });
        version.PinBusinessStatuses(JsonSerializer.Serialize(snapshot, IntegrationJson.Options));
    }

    [Theory]
    [InlineData("one,two,event16")]
    [InlineData("event16,two,one")]
    public async Task BusinessStatus_JoinUsesConfiguredPriorityOnceAcrossReloadAndRedelivery(string order)
    {
        var seed = await SeedRoutingAsync(configure: version => PinTestStatuses(version,
            new() { ["one_met"] = new("REVIEW", null), ["two_met"] = new("CORRECTION", null) },
            new() { ["join"] = new([new("CORRECTION", "CORRECTION"), new("REVIEW", "REVIEW")], "Keep", null) }));
        var now = DateTime.UtcNow;
        var root = (await BuildEngine(_db, Integrations()).StartAsync(_orgId, seed.Binding.Id, "case", "status-join", now, pinnedWorkflowVersionId: seed.Version)).Value;
        foreach (var key in order.Split(','))
        {
            _db.ChangeTracker.Clear();
            (await _db.WorkflowInstances.FindAsync(root.Id))!.BusinessStatus!.Code.Should().Be("NEW");
            var visit = await _db.ActivityInstances.SingleAsync(a => a.ActivityNodeKey == key);
            var engine = BuildEngine(_db, Integrations());
            for (var delivery = 0; delivery < 2; delivery++)
                (await engine.CompleteExternalActivityAsync(visit.Id, new Dictionary<string, object?> { ["approved"] = true }, "success", null, now)).IsSuccess.Should().BeTrue();
        }
        _db.ChangeTracker.Clear();
        (await _db.WorkflowInstances.FindAsync(root.Id))!.BusinessStatus!.Code.Should().Be("CORRECTION");
        var decision = await _db.WorkflowEvents.SingleAsync(e => e.EventType == WorkflowEventType.JoinStatusResolved);
        using var payload = JsonDocument.Parse(decision.PayloadJson!);
        payload.RootElement.GetProperty("versionId").GetGuid().Should().Be(seed.Version);
        payload.RootElement.GetProperty("occurrenceId").GetGuid().Should().Be((await _db.RoutingActivations.SingleAsync()).Id);
        (await _db.WorkflowEvents.CountAsync(e => e.EventType == WorkflowEventType.BranchStatusProposed)).Should().Be(2);
    }

    [Fact]
    public async Task BusinessStatus_ReentryUsesTheTaskDefaultAndRedeliveryPreservesTheNewVisit()
    {
        var now = DateTime.UtcNow;
        var seed = SeedWorkspace(now, version => PinTestStatuses(version, new() { ["enter"] = new("REVIEW", null) },
            nodes: new() { ["activity"] = new("CORRECTION", "PENDING", null) }));
        var engine = BuildEngine(_db);
        var root = (await engine.StartAsync(_orgId, seed.Binding.Id, "case", "status-return", now, pinnedWorkflowVersionId: seed.Version)).Value;
        root.BusinessStatus!.Code.Should().Be("REVIEW");
        var timer = await _db.WorkflowTimers.SingleAsync();
        (await engine.ResumeFromTimerAsync(timer.Id, now.AddSeconds(5))).IsSuccess.Should().BeTrue();
        (await engine.ResumeFromCallActivityAsync(root.Id, "activity", now.AddSeconds(5))).IsSuccess.Should().BeTrue();
        root.BusinessStatus.Code.Should().Be("REVIEW");
        var item = await _db.WorkItems.SingleAsync();
        var actor = Guid.NewGuid();
        item.Claim(actor, now.AddSeconds(6));
        item.Complete(actor, "REJECT", now.AddSeconds(7), "Correction");
        await _db.SaveChangesAsync();
        for (var delivery = 0; delivery < 2; delivery++)
            (await engine.AdvanceAsync(root.Id, item.Id, now.AddSeconds(7))).IsSuccess.Should().BeTrue();
        root.BusinessStatus.Code.Should().Be("CORRECTION");
        var visits = await _db.ActivityInstances.Where(a => a.ActivityType == ActivityType.MainActivity).ToListAsync();
        visits.Should().HaveCount(2);
        visits.Should().OnlyContain(a => a.BusinessStatus != null && a.BusinessStatus.Code == "PENDING");
        (await _db.WorkflowEvents.CountAsync(e => e.EventType == WorkflowEventType.BusinessStatusChanged)).Should().Be(5);
    }

    [Fact]
    public async Task BusinessStatus_LegacyExecutionRemainsUnsetWithoutHistory()
    {
        var now = DateTime.UtcNow;
        var seed = SeedWorkspace(now);
        var root = (await BuildEngine(_db).StartAsync(_orgId, seed.Binding.Id, "case", "legacy-status", now, pinnedWorkflowVersionId: seed.Version)).Value;
        root.BusinessStatus.Should().BeNull();
        (await _db.ActivityInstances.ToListAsync()).Should().OnlyContain(a => a.BusinessStatus == null);
        (await _db.WorkflowEvents.AnyAsync(e => e.EventType == WorkflowEventType.BusinessStatusChanged)).Should().BeFalse();
    }
}
