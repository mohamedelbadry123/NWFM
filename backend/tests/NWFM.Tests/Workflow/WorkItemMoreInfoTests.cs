using System.Text.Json;
using FluentAssertions;
using global::Workflow.Application.Abstractions;
using global::Workflow.Application.Integrations;
using global::Workflow.Application.Workspace;
using global::Workflow.Domain.Entities;
using global::Workflow.Domain.Enums;
using global::Workflow.Infrastructure.Services;
using Microsoft.EntityFrameworkCore;
using Moq;
using NWFM.Shared.Constants;
using NWFM.Shared.Integration.Forms;
using NWFM.Shared.Integration.Workflow;
using NWFM.Shared.Organization;
using NWFM.Shared.Results;

namespace NWFM.Tests.Modules.Workflow;

public sealed partial class WorkflowRuntimeEnginePathTests
{
    [Fact]
    public async Task TaskTypeHistoryRetainsValuesAndSeparateLayoutsWhenTheInstanceFinishes()
    {
        var now = DateTime.UtcNow;
        var viewer = Guid.NewGuid();
        var typeId = Guid.NewGuid();
        var seed = SeedWorkflowB(_db, _orgId, now);
        var childSeed = SeedWorkflowD(_db, _orgId, now);
        var version = (await _db.WorkflowVersions.FindAsync(seed.VersionId))!;
        var childVersion = (await _db.WorkflowVersions.FindAsync(childSeed.VersionId))!;
        childVersion.SetWorkspace(JsonSerializer.Serialize(new WorkflowWorkspaceDefinition("Child", "C", "B", DesignerVersion: 4), IntegrationJson.Options));
        MoreInfoLayout Layout(string id, string label) => new([new(id, label, "المعلومات", [
            new("reference", "Reference", "المرجع", new(version.WorkflowDefinitionId, version.Id, "$input", "WorkflowInput", "reference"), Placement: new(1, 5, 2)),
            new("decision", "Decision", "القرار", new(childVersion.WorkflowDefinitionId, childVersion.Id, "decision", "EventOutput", "outcome"), Placement: new(2, 1, 6))
        ])]);
        var layouts = new Dictionary<string, MoreInfoLayout>
        {
            ["first"] = Layout("first", "First layout"),
            ["second"] = Layout("second", "Second layout"),
            ["third"] = Layout("third", "Third layout"),
            ["fourth"] = Layout("fourth", "Fourth layout")
        };
        version.SetWorkspace(JsonSerializer.Serialize(new WorkflowWorkspaceDefinition("Main", "C", "B", DesignerVersion: 4)
        { TaskTypeMoreInfo = JsonSerializer.SerializeToElement(layouts, IntegrationJson.Options) }, IntegrationJson.Options));
        var config = JsonSerializer.Serialize(new BusinessActivityConfiguration { TaskTypeId = typeId }, IntegrationJson.Options);
        _db.ActivityDefinitions.AddRange(
            ActivityDefinition.Create(version.Id, "first", ActivityType.MainActivity, "First", now, configurationJson: config),
            ActivityDefinition.Create(version.Id, "second", ActivityType.MainActivity, "Second", now, configurationJson: config),
            ActivityDefinition.Create(version.Id, "third", ActivityType.MainActivity, "Third", now, configurationJson: config),
            ActivityDefinition.Create(version.Id, "fourth", ActivityType.MainActivity, "Fourth", now, configurationJson: config));
        _db.WorkflowVariableDefinitions.Add(WorkflowVariableDefinition.Create(version.Id, "reference", "Reference", VariableDataType.String, now));
        var instance = WorkflowInstance.Start(_orgId, seed.Binding.Id, version.Id, "parent", "case", "timer", now, startedByUserId: viewer);
        instance.SetExecutionContext(new OrgLocation("C", "B", null, null), false);
        _db.WorkflowInstances.Add(instance);
        _db.MoreInfoInputs.Add(WorkflowMoreInfoInputs.Capture(instance, """{"reference":"case-123"}"""));
        var first = ActivityInstance.Start(_orgId, instance.Id, "first", ActivityType.MainActivity, "First", now);
        _db.ActivityInstances.Add(first);
        WorkflowInstance StartChild(ActivityInstance owner)
        {
            var execution = WorkflowInstance.Start(_orgId, childSeed.Binding.Id, childVersion.Id, owner.ActivityNodeKey,
                instance.BusinessEntityId, "review", owner.StartedAt, startedByUserId: viewer,
                parentInstanceId: instance.Id, parentActivityNodeKey: owner.ActivityNodeKey);
            execution.AttachParentActivity(owner.Id);
            execution.SetExecutionContext(instance.Location, false);
            _db.WorkflowInstances.Add(execution);
            return execution;
        }
        var firstChild = StartChild(first);
        var review = ActivityInstance.Start(_orgId, firstChild.Id, "review", ActivityType.UserTask, "Review", now);
        _db.ActivityInstances.Add(review);
        await _db.SaveChangesAsync();

        var access = new Mock<IWorkflowActorAccess>();
        var otherViewer = Guid.NewGuid();
        access.Setup(a => a.GetAsync(It.Is<Guid>(id => id == viewer || id == otherViewer), It.IsAny<CancellationToken>())).ReturnsAsync(
            new WorkflowActorAccess([NwfmPolicies.ViewInstances], OrgScopeSet.Unrestricted(), OrgHierarchy.Build([], [], [])));
        var reader = new WorkItemMoreInfo(_db, new MappingSourceResolver(_db, access.Object, Mock.Of<IFormGateway>()),
            access.Object, Mock.Of<IWorkflowFeatureGate>(g => g.EnsureEnabled() == Result.Success()));

        var active = (await reader.ReadTaskTypeAsync(_orgId, instance.Id, first.Id, viewer, default)).Value;
        var v2 = WorkflowVersion.CreateDraft(version.WorkflowDefinitionId, 2, viewer, now);
        _db.WorkflowVersions.Add(v2);
        var original = layouts["first"].Sections.Single();
        for (var row = 2; row <= 7; row++)
        {
            var rearranged = original with { Fields = original.Fields.Select(f => f with { Placement = f.Placement! with { Row = f.Placement.Row + row } }).ToList() };
            var updated = new Dictionary<string, MoreInfoLayout>(layouts) { ["first"] = new([rearranged]) };
            v2.SetWorkspace(JsonSerializer.Serialize(new WorkflowWorkspaceDefinition("Main", "C", "B", DesignerVersion: 4)
            { TaskTypeMoreInfo = JsonSerializer.SerializeToElement(updated, IntegrationJson.Options) }, IntegrationJson.Options));
            await _db.SaveChangesAsync();
        }
        v2.Publish(viewer, now.AddSeconds(1));
        await _db.SaveChangesAsync();
        var secondViewerRead = (await reader.ReadTaskTypeAsync(_orgId, instance.Id, first.Id, otherViewer, default)).Value;
        JsonSerializer.Serialize(secondViewerRead.Sections, IntegrationJson.Options).Should().Be(JsonSerializer.Serialize(active.Sections, IntegrationJson.Options));
        active.Sections.Single().Fields[0].Placement.Should().Be(new MoreInfoPlacement(1, 5, 2));
        MoreInfoLayout.ReadTaskTypes(WorkflowWorkspaceDefinition.Read(v2.WorkspaceJson))["first"].Sections.Single().Fields[0].Placement.Should().Be(new MoreInfoPlacement(8, 5, 2));
        active.State.Should().Be("Active");
        active.TaskTypeId.Should().Be(typeId);
        active.Sections.Single().TitleEn.Should().Be("First layout");
        active.Sections.Single().Fields.Single(f => f.Id == "reference").Value!.Value.GetString().Should().Be("case-123");
        active.Sections.Single().Fields.Single(f => f.Id == "decision").State.Should().Be("Missing");

        var decision = WorkflowMappingInvocation.Create(_orgId, instance.Id, review.Id, review.ExecutionTokenId, viewer,
            firstChild.Id, childVersion.Id, "decision", "OptionalEvent", "{}", "first-decision", now.AddSeconds(1));
        decision.Complete("""{"outcome":"approved"}""", now.AddSeconds(2));
        _db.MappingInvocations.Add(decision);
        await _db.SaveChangesAsync();
        var withEvent = (await reader.ReadTaskTypeAsync(_orgId, instance.Id, first.Id, viewer, default)).Value;
        withEvent.Sections.Single().Fields.Single(f => f.Id == "decision").Value!.Value.GetString().Should().Be("approved");

        await reader.CaptureTaskTypeAsync(instance, version, first, default);
        first.Complete(now.AddMinutes(1));
        firstChild.Complete(now.AddMinutes(1));
        var second = ActivityInstance.Start(_orgId, instance.Id, "second", ActivityType.MainActivity, "Second", now.AddMinutes(1));
        _db.ActivityInstances.Add(second);
        StartChild(second);
        await _db.SaveChangesAsync();

        decision.Complete("""{"outcome":"late change"}""", now.AddMinutes(2));
        await _db.SaveChangesAsync();
        var historical = (await reader.ReadTaskTypeAsync(_orgId, instance.Id, first.Id, viewer, default)).Value;
        historical.Sections.Single().Fields.Select(f => f.Placement).Should().Equal(active.Sections.Single().Fields.Select(f => f.Placement));
        historical.State.Should().Be("Historical");
        historical.ExecutionStatus.Should().Be("Completed");
        historical.Sections.Single().Fields.Single(f => f.Id == "decision").Value!.Value.GetString().Should().Be("approved");
        var next = (await reader.ReadTaskTypeAsync(_orgId, instance.Id, second.Id, viewer, default)).Value;
        next.TaskTypeId.Should().Be(typeId);
        next.Sections.Single().TitleEn.Should().Be("Second layout");
        next.Sections.Single().Fields.Single(f => f.Id == "decision").State.Should().Be("Missing");
        second.Complete(now.AddMinutes(3));
        var lastVisits = new List<Guid>();
        foreach (var nodeKey in new[] { "third", "fourth" })
        {
            var startedAt = now.AddMinutes(3 + lastVisits.Count * 2);
            var execution = ActivityInstance.Start(_orgId, instance.Id, nodeKey, ActivityType.MainActivity, nodeKey, startedAt);
            _db.ActivityInstances.Add(execution);
            var child = StartChild(execution);
            var step = ActivityInstance.Start(_orgId, child.Id, "review", ActivityType.UserTask, "Review", startedAt);
            _db.ActivityInstances.Add(step);
            var outcome = WorkflowMappingInvocation.Create(_orgId, instance.Id, step.Id, step.ExecutionTokenId, viewer,
                child.Id, childVersion.Id, "decision", "OptionalEvent", "{}", nodeKey + "-decision", startedAt);
            outcome.Complete(JsonSerializer.Serialize(new { outcome = nodeKey }), startedAt.AddSeconds(5));
            _db.MappingInvocations.Add(outcome);
            await _db.SaveChangesAsync();
            await reader.CaptureTaskTypeAsync(instance, version, execution, default);
            execution.Complete(startedAt.AddMinutes(1));
            child.Complete(startedAt.AddMinutes(1));
            lastVisits.Add(execution.Id);
        }
        instance.Complete(now.AddMinutes(6));
        await _db.SaveChangesAsync();
        var list = (await reader.ReadInstanceTaskTypesAsync(_orgId, instance.Id, viewer, default)).Value;
        list.Select(visit => visit.TaskTypeExecutionId).Should().Equal([first.Id, second.Id, .. lastVisits]);
        list.Select(visit => visit.Sections.Single().TitleEn).Should().Equal("First layout", "Second layout", "Third layout", "Fourth layout");
        list.Should().OnlyContain(visit => visit.State == "Historical");
        list.Should().OnlyContain(visit => visit.TaskTypeId == typeId);
        list[1].Sections.Single().Fields.Single(f => f.Id == "reference").Value!.Value.GetString().Should().Be("case-123");
        list[2].Sections.Single().Fields.Single(f => f.Id == "decision").Value!.Value.GetString().Should().Be("third");
        list[3].Sections.Single().Fields.Single(f => f.Id == "decision").Value!.Value.GetString().Should().Be("fourth");
        (await reader.ReadInstanceTaskTypesAsync(Guid.NewGuid(), instance.Id, viewer, default)).IsFailure.Should().BeTrue();
        (await reader.ReadTaskTypeAsync(Guid.NewGuid(), instance.Id, second.Id, viewer, default)).IsFailure.Should().BeTrue();
        (await reader.ReadTaskTypeAsync(_orgId, Guid.NewGuid(), second.Id, viewer, default)).IsFailure.Should().BeTrue();
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task MoreInfoStoresAtStepEntryAndReadsItsOriginalValues(bool hasInitiatingActor)
    {
        var now = DateTime.UtcNow;
        var viewer = Guid.NewGuid();
        var parent = SeedWorkflowB(_db, _orgId, now);
        var child = SeedWorkflowD(_db, _orgId, now);
        var parentVersion = (await _db.WorkflowVersions.FindAsync(parent.VersionId))!;
        var childVersion = (await _db.WorkflowVersions.FindAsync(child.VersionId))!;
        var settings = new WorkflowWorkspaceDefinition("Main", "C", "B");
        var layout = new MoreInfoLayout([new("inspection", "Inspection", "الفحص", [
            new("status", "Status at entry", "الحالة عند الدخول", new(childVersion.WorkflowDefinitionId, childVersion.Id, "review", "StepMetadata", "Status"))
        ])]);
        parentVersion.SetWorkspace(JsonSerializer.Serialize(settings, IntegrationJson.Options));
        childVersion.SetWorkspace(JsonSerializer.Serialize(settings with
        { Kind = "Child", MoreInfo = JsonSerializer.SerializeToElement(layout, IntegrationJson.Options) }, IntegrationJson.Options));
        var root = WorkflowInstance.Start(_orgId, parent.Binding.Id, parent.VersionId, "parent", "case", "timer", now,
            startedByUserId: hasInitiatingActor ? viewer : null);
        root.SetExecutionContext(new OrgLocation("C", "B", null, null), false);
        _db.WorkflowInstances.Add(root);
        await _db.SaveChangesAsync();
        var access = new Mock<IWorkflowActorAccess>();
        access.Setup(a => a.GetAsync(viewer, It.IsAny<CancellationToken>())).ReturnsAsync(
            new WorkflowActorAccess([NwfmPolicies.ViewInstances], OrgScopeSet.Unrestricted(), OrgHierarchy.Build([], [], [])));
        var resolver = new MappingSourceResolver(_db, access.Object, Mock.Of<IFormGateway>());
        var gate = Mock.Of<IWorkflowFeatureGate>(g => g.EnsureEnabled() == Result.Success());
        var moreInfo = new WorkItemMoreInfo(_db, resolver, access.Object, gate);
        var engine = BuildEngine(_db, moreInfo: moreInfo);
        _assignmentResolver.Setup(r => r.ResolveGroupAsync(It.IsAny<Guid>(), It.IsAny<Guid>(), It.IsAny<string?>(),
            It.IsAny<Guid?>(), It.IsAny<CancellationToken>())).ReturnsAsync(Result.Success(Guid.NewGuid()));
        _candidateFactory.Setup(c => c.CreateCandidatesAsync(It.IsAny<Guid>(), It.IsAny<Guid>(), It.IsAny<Guid>(),
            It.IsAny<DateTime>(), It.IsAny<CancellationToken>())).ReturnsAsync(Array.Empty<WorkItemCandidate>());

        var started = await engine.StartAsync(_orgId, child.Binding.Id, "case", "child", now, parentInstanceId: root.Id,
            pinnedWorkflowVersionId: childVersion.Id);
        started.IsSuccess.Should().BeTrue(started.IsFailure ? started.Error.Message : "");
        var item = await _db.WorkItems.SingleAsync();
        var execution = await _db.ActivityInstances.SingleAsync(a => a.Id == item.ActivityInstanceId);
        var originalStatus = execution.Status.ToString();
        execution.Complete(now.AddMinutes(1));
        await _db.SaveChangesAsync();
        _db.ChangeTracker.Clear();

        var snapshot = await moreInfo.ReadAsync(_orgId, item.Id, viewer, default);
        snapshot.IsSuccess.Should().BeTrue();
        snapshot.Value.State.Should().Be("Captured");
        var field = snapshot.Value.Sections.Single().Fields.Single();
        field.State.Should().Be(hasInitiatingActor ? "Available" : "Restricted");
        if (hasInitiatingActor) field.Value!.Value.GetString().Should().Be(originalStatus);
        else field.Value.Should().BeNull();
        var reread = await moreInfo.ReadAsync(_orgId, item.Id, viewer, default);
        JsonSerializer.Serialize(reread.Value, IntegrationJson.Options)
            .Should().Be(JsonSerializer.Serialize(snapshot.Value, IntegrationJson.Options));
        (await _db.WorkItemMoreInfo.CountAsync()).Should().Be(1);
        (await moreInfo.ReadAsync(Guid.NewGuid(), item.Id, viewer, default)).IsFailure.Should().BeTrue();
        // An existing work item without a historical capture must never invent one on read.
        _db.WorkItemMoreInfo.Remove(await _db.WorkItemMoreInfo.SingleAsync());
        await _db.SaveChangesAsync();
        (await moreInfo.ReadAsync(_orgId, item.Id, viewer, default)).Value.State.Should().Be("Unavailable");
        (await _db.WorkItemMoreInfo.CountAsync()).Should().Be(0);
        access.Setup(a => a.GetAsync(viewer, It.IsAny<CancellationToken>())).ReturnsAsync((WorkflowActorAccess?)null);
        (await moreInfo.ReadAsync(_orgId, item.Id, viewer, default)).IsFailure.Should().BeTrue();
    }
}
