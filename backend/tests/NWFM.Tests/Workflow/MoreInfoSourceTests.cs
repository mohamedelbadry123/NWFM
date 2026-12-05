namespace NWFM.Tests.Modules.Workflow;

using System.Text.Json;
using FluentAssertions;
using global::Workflow.Application.Mapping;
using global::Workflow.Application.Workspace;
using global::Workflow.Domain.Entities;
using global::Workflow.Domain.Enums;
using global::Workflow.Infrastructure.Services;
using Microsoft.EntityFrameworkCore;
using Moq;
using NWFM.Shared.Integration.Workflow;

public sealed partial class WorkflowRuntimeEnginePathTests
{
    [Theory]
    [InlineData("InstanceLink")]
    [InlineData("BusinessKey")]
    [InlineData("CorrelationKey")]
    public async Task MoreInfoSelectsOnlyThePinnedRootAndPersistsItsAccessProvenance(string mode)
    {
        var services = MappingServices();
        var seed = await TypedSeed(Guid.NewGuid());
        var actor = Guid.NewGuid();
        var now = DateTime.UtcNow;
        var origin = WorkflowInstance.Start(_orgId, seed.Binding.Id, seed.Version.Id, "origin", "business", "review", now, correlationId: "correlation");
        var target = WorkflowInstance.Start(_orgId, seed.Binding.Id, seed.Version.Id, "target", "business", "prior", now.AddMinutes(-5), correlationId: "correlation");
        var sourceStep = ActivityInstance.Start(_orgId, target.Id, "prior", ActivityType.UserTask, "Inspection", now.AddMinutes(-4));
        sourceStep.Complete(now.AddMinutes(-3));
        var review = ActivityInstance.Start(_orgId, origin.Id, "review", ActivityType.UserTask, "Approval", now);
        var item = WorkItem.Create(_orgId, origin.Id, review.Id, Guid.NewGuid(), now);
        var input = WorkflowVariableDefinition.Create(seed.Version.Id, "inspectionId", "Inspection ID", VariableDataType.Guid, now);
        var values = JsonSerializer.Serialize(new Dictionary<string, Guid> { ["$input.inspectionId"] = target.Id });
        _db.AddRange(ActivityDefinition.Create(seed.Version.Id, "prior", ActivityType.UserTask, "Inspection", now), origin, target, review, sourceStep, input, new WorkflowRoutingScope
        {
            Id = origin.Id,
            WorkflowInstanceId = origin.Id,
            OrganizationId = _orgId,
            ValuesJson = values
        });
        await _db.SaveChangesAsync();
        var source = new SourceReference(seed.Version.WorkflowDefinitionId, seed.Version.Id, "prior", "StepMetadata", "Status");
        var field = new MoreInfoField("inspection", "Inspection", "تفتيش", source,
            new(mode, seed.Version.WorkflowDefinitionId, seed.Version.Id, mode == "InstanceLink" ? "inspectionId" : null));

        var receipt = await services.Resolver.ResolveMoreInfoAsync(item, field, actor, default);

        receipt.State.Should().Be("Available");
        receipt.Value.GetString().Should().Be("Completed");
        receipt.InstanceId.Should().Be(target.Id);
        receipt.Dependencies.Should().Contain(s => s.InstanceId == target.Id && s.Source.Kind == "WorkflowInstance");
        if (mode == "InstanceLink") receipt.Dependencies.Should().Contain(s => s.InstanceId == origin.Id && s.Source.Kind == "WorkflowInput");
        await services.Resolver.AuthorizeMoreInfoAsync(receipt with { Value = default }, _orgId, actor, default);
        var differentRoot = WorkflowVersion.CreateDraft(seed.Version.WorkflowDefinitionId, 2, actor, now);
        differentRoot.SetWorkspace(Config(new WorkflowWorkspaceDefinition("Main", "C", "OTHER", DesignerVersion: 4)));
        _db.Add(differentRoot);
        await _db.SaveChangesAsync();
        var readAccess = new MappingSourceResolver.MoreInfoReadAccess(differentRoot.Id);
        await FluentActions.Invoking(() => services.Resolver.AuthorizeMoreInfoAsync(receipt, _orgId, actor, default, readAccess))
            .Should().ThrowAsync<UnauthorizedAccessException>();
        services.Access.Setup(s => s.GetAsync(actor, It.IsAny<CancellationToken>())).ReturnsAsync((WorkflowActorAccess?)null);
        await FluentActions.Invoking(() => services.Resolver.AuthorizeMoreInfoAsync(receipt, _orgId, actor, default))
            .Should().ThrowAsync<UnauthorizedAccessException>();
    }

    [Fact]
    public async Task MoreInfoAmbiguousCriteriaRequiresExplicitLatestAndNeverSelectsTheCurrentRoot()
    {
        var services = MappingServices();
        var seed = await TypedSeed(Guid.NewGuid());
        var now = DateTime.UtcNow;
        WorkflowInstance Start(string key, int age) => WorkflowInstance.Start(_orgId, seed.Binding.Id, seed.Version.Id,
            key, "same-key", "review", now.AddMinutes(-age));
        var origin = Start("origin", 0);
        var latest = Start("latest", 1);
        var oldest = Start("oldest", 2);
        var activity = ActivityInstance.Start(_orgId, origin.Id, "review", ActivityType.UserTask, "Review", now);
        var item = WorkItem.Create(_orgId, origin.Id, activity.Id, Guid.NewGuid(), now);
        _db.AddRange(ActivityDefinition.Create(seed.Version.Id, "review", ActivityType.UserTask, "Review", now), origin, latest, oldest, activity);
        await _db.SaveChangesAsync();
        var source = new SourceReference(seed.Version.WorkflowDefinitionId, seed.Version.Id, "review", "StepMetadata", "Name");
        var selector = new MoreInfoSelector("BusinessKey", seed.Version.WorkflowDefinitionId, seed.Version.Id);
        var field = new MoreInfoField("prior", "Prior", "السابق", source, selector);
        var actor = Guid.NewGuid();

        await FluentActions.Invoking(() => services.Resolver.ResolveMoreInfoAsync(item, field, actor, default))
            .Should().ThrowAsync<FormatException>();
        var latestField = field with { Selector = selector with { MultipleMatches = "Latest" } };
        var capture = new MappingSourceResolver.MoreInfoCapture();
        var missing = await services.Resolver.ResolveMoreInfoAsync(item, latestField, actor, default, capture);
        missing.State.Should().Be("Missing");
        missing.InstanceId.Should().Be(latest.Id);
        var newcomer = Start("newcomer", 0);
        _db.Add(newcomer);
        await _db.SaveChangesAsync();
        (await services.Resolver.ResolveMoreInfoAsync(item, latestField, actor, default, capture)).InstanceId.Should().Be(latest.Id);
        (await services.Resolver.ResolveMoreInfoAsync(item, latestField, actor, default)).InstanceId.Should().Be(newcomer.Id);
    }

    [Fact]
    public async Task MoreInfoFreezesOnlyDeclaredNonSensitiveVersionThreeInputsAtStart()
    {
        var now = DateTime.UtcNow;
        var seed = SeedWorkflowB(_db, _orgId, now);
        var version = (await _db.WorkflowVersions.FindAsync(seed.VersionId))!;
        version.SetWorkspace(Config(new WorkflowWorkspaceDefinition("Main", "C", "B", DesignerVersion: 3)));
        _db.AddRange(WorkflowVariableDefinition.Create(seed.VersionId, "ticket", "Ticket", VariableDataType.String, now, defaultValue: "original"),
            WorkflowVariableDefinition.Create(seed.VersionId, "private", "Private", VariableDataType.String, now, isSensitive: true, defaultValue: "private-data"));
        await _db.SaveChangesAsync();
        var engine = BuildEngine(_db);
        var started = await engine.StartAsync(_orgId, seed.Binding.Id, "business", "v3-key", now,
            pinnedWorkflowVersionId: seed.VersionId);
        started.IsSuccess.Should().BeTrue(started.IsFailure ? started.Error.Message : "");
        var instance = started.Value;
        var frozen = await _db.MoreInfoInputs.SingleAsync(s => s.WorkflowInstanceId == instance.Id);
        var values = JsonSerializer.Deserialize<Dictionary<string, JsonElement>>(frozen.ValuesJson)!;
        values.Should().ContainSingle();
        values["ticket"].GetString().Should().Be("original");
        (await _db.RoutingScopes.AnyAsync(s => s.Id == instance.Id)).Should().BeFalse();
        var live = await _db.WorkflowVariables.SingleAsync(v => v.WorkflowInstanceId == instance.Id && v.VariableName == "ticket");
        live.SetValue(JsonSerializer.Serialize("changed"), now.AddMinutes(1));
        await _db.SaveChangesAsync();
        var item = WorkItem.Create(_orgId, instance.Id, Guid.NewGuid(), Guid.NewGuid(), now.AddMinutes(2));
        var source = new SourceReference(version.WorkflowDefinitionId, version.Id, "$input", "WorkflowInput", "ticket");
        var field = new MoreInfoField("ticket", "Ticket", "Ticket", source);
        var services = MappingServices();
        var actor = Guid.NewGuid();
        (await services.Resolver.ResolveMoreInfoAsync(item, field, actor, default)).Value.GetString().Should().Be("original");
        _db.MoreInfoInputs.Remove(frozen);
        await _db.SaveChangesAsync();
        (await services.Resolver.ResolveMoreInfoAsync(item, field, actor, default)).State.Should().Be("Missing");
    }
}
