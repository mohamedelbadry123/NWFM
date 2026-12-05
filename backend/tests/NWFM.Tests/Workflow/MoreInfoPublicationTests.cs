using System.Text.Json;
using FluentAssertions;
using Moq;
using NWFM.Shared.Results;
using Workflow.Application.Abstractions;
using Workflow.Application.Commands.CloneWorkflowVersion;
using Workflow.Application.Commands.SaveWorkflowDraftXml;
using Workflow.Application.Integrations;
using Workflow.Application.Mapping;
using Workflow.Application.Workspace;
using Workflow.Domain.Entities;
using Workflow.Domain.Repositories;
using Workflow.Infrastructure.Services;

namespace NWFM.Tests.Modules.Workflow;

public sealed class MoreInfoPublicationTests
{
    private readonly WorkflowVersion child = WorkflowVersion.CreateDraft(Guid.NewGuid(), 1, Guid.NewGuid(), DateTime.UtcNow);
    private readonly WorkflowWorkspaceDefinition settings = new("Child", DesignerVersion: 4)
    {
        ParentDefinitionId = Guid.NewGuid(),
        TaskTypeId = Guid.NewGuid(),
        ParentNodeKey = "inspection"
    };

    private MoreInfoField Field => new("number", "Application number", "رقم الطلب",
        new(child.WorkflowDefinitionId, child.Id, "$input", "WorkflowInput", "number"));

    private WorkflowWorkspaceDefinition WithLayout(MoreInfoField field, MappingTreePin? tree = null) =>
        settings with
        {
            MoreInfo = JsonSerializer.SerializeToElement(new MoreInfoLayout(
            [new("application", "Application", "الطلب", [field])], tree), IntegrationJson.Options)
        };

    [Fact]
    public void RoundTripPreservesOrderedLayoutAndOldWorkspacesHaveNoLayout()
    {
        var saved = JsonSerializer.Serialize(WithLayout(Field), IntegrationJson.Options);
        MoreInfoLayout.Read(WorkflowWorkspaceDefinition.Read(saved))!.Sections.Single().Fields.Single().Should().Be(Field);
        MoreInfoLayout.Read(WorkflowWorkspaceDefinition.Read("""{"kind":"Child","designerVersion":3}""")).Should().BeNull();
        JsonSerializer.Serialize(settings, IntegrationJson.Options).Should().NotContain("moreInfo");
    }

    [Fact]
    public async Task ChildCanPublishOnlyExactCurrentCatalogReferences()
    {
        var field = Field;
        var catalog = new Mock<IDesignerMappingCatalog>(MockBehavior.Strict);
        var source = new SourceDescriptor(field.Source, "Number", [], new("string"), "InvocationStart");
        catalog.Setup(c => c.GetMoreInfoAsync(child.WorkflowDefinitionId, child.Id, default))
            .ReturnsAsync(Result.Success(new MappingCatalog([source], [])));
        (await MoreInfoPublication.ValidateAsync(child, WithLayout(field), catalog.Object, default)).Should().BeNull();
        var forged = field with { Source = field.Source with { FieldKey = "other" } };
        (await MoreInfoPublication.ValidateAsync(child, WithLayout(forged), catalog.Object, default)).Should().NotBeNull();
    }

    [Fact]
    public async Task RelatedAndParentPinsHaveDistinctBoundaries()
    {
        var catalog = new Mock<IDesignerMappingCatalog>(MockBehavior.Strict);
        catalog.Setup(c => c.MoreInfoRelatedAsync(child.WorkflowDefinitionId, child.Id, default, null, null)).ReturnsAsync([]);
        var field = Field;
        var other = new MappingTreePin(Guid.NewGuid(), Guid.NewGuid());
        var foreignPin = field with { Selector = new("BusinessKey", other.WorkflowDefinitionId, other.WorkflowVersionId) };
        (await MoreInfoPublication.ValidateAsync(child, WithLayout(foreignPin), catalog.Object, default))
            .Should().Contain("related workflow");
        (await MoreInfoPublication.ValidateAsync(child, WithLayout(field, other), catalog.Object, default))
            .Should().Contain("owning main workflow");
    }

    [Fact]
    public void LinkNeedsAnInputAndFieldIdentitiesMustBeUnique()
    {
        var field = Field;
        var link = field with { Selector = new("InstanceLink", Guid.NewGuid(), Guid.NewGuid()) };
        MoreInfoLayout.Read(WithLayout(link))!.ValidateShape().Should().Contain("match rule");
        new MoreInfoLayout([new("a", "A", "أ", [field, field])]).ValidateShape().Should().Contain("unique identifier");
    }

    [Fact]
    public void RelatedScopeComparesTheWholeNormalizedSet()
    {
        var east = new WorkflowOrganizationScope("Cluster", "E", "E");
        var riyadh = new WorkflowOrganizationScope("Cbu", "R", "C", "R");
        var original = settings with { SchemaVersion = 2, OrganizationScopes = [east, riyadh] };
        WorkflowChildMatch.SameMoreInfoScope(original, original with { OrganizationScopes = [riyadh, east with { Code = "e", ClusterCode = "e" }] }).Should().BeTrue();
        WorkflowChildMatch.SameMoreInfoScope(original, original with { OrganizationScopes = [riyadh] }).Should().BeFalse();
        WorkflowChildMatch.SameMoreInfoScope(original, original with { OrganizationScopes = [east, new("Branch", "R", "C", "R")] }).Should().BeFalse();
        WorkflowChildMatch.SameMoreInfoScope(original, null).Should().BeFalse();
    }

    [Fact]
    public void RejectsOverlapsAndInvalidSlotsWhileKeepingLegacyLayoutsReadable()
    {
        var left = Field with { Placement = new(1, 1, 2) };
        var right = Field with { Id = "second", Placement = new(1, 5, 2) };
        string? Check(params MoreInfoField[] fields) => new MoreInfoLayout([new("case", "Case", "", fields)]).ValidateShape();
        Check(left, right).Should().BeNull();
        Check(Field).Should().BeNull();
        Check(left, right with { Placement = new(1, 2, 3) }).Should().Contain("overlap");
        Check(left, right with { Placement = new(2, 5, 3) }).Should().Contain("position");
        Check(left, right with { Placement = null }).Should().Contain("position");
    }

    [Fact]
    public async Task DraftChecksTheSubmittedScopeBeforeAcceptingARelatedField()
    {
        var source = Field.Source with { WorkflowDefinitionId = Guid.NewGuid(), WorkflowVersionId = Guid.NewGuid() };
        var layout = WithLayout(Field with { Source = source, Selector = new("BusinessKey", source.WorkflowDefinitionId, source.WorkflowVersionId) });
        var submitted = layout with { DesignerVersion = 3, OrganizationScopes = [new("Cluster", "E", "E")] };
        var xml = System.Xml.Linq.XElement.Parse("""<Workflow><Activities><Activity nodeKey="start" type="Start" name="Start"/></Activities></Workflow>""");
        xml.SetAttributeValue("workspaceJson", JsonSerializer.Serialize(submitted, IntegrationJson.Options));
        var catalog = new Mock<IDesignerMappingCatalog>(MockBehavior.Strict);
        catalog.Setup(c => c.MoreInfoRelatedAsync(child.WorkflowDefinitionId, child.Id, default, It.Is<WorkflowWorkspaceDefinition?>(w => w != null && w.OrganizationScopes![0].Code == "E"), null)).ReturnsAsync([]);
        var versions = new Mock<IWorkflowVersionRepository>();
        versions.Setup(r => r.GetByIdAsync(child.Id, default)).ReturnsAsync(child);
        var gate = new Mock<IWorkflowFeatureGate>();
        gate.Setup(g => g.EnsureEnabled()).Returns(Result.Success());
        var handler = new SaveWorkflowDraftXmlCommandHandler(gate.Object, versions.Object, new WorkflowXmlCompiler(), catalog: catalog.Object);
        var result = await handler.Handle(new(child.Id, xml.ToString()), default);
        result.IsFailure.Should().BeTrue();
        result.Error.Code.Should().Be("Workflow.MoreInfo.Invalid");
        versions.Verify(r => r.SaveChangesAsync(default), Times.Never);
    }

    [Fact]
    public async Task CloningRepinsOnlyLocalFieldsAndHashesTheNewXml()
    {
        var field = Field with { Placement = new(2, 4, 3) };
        var remotePin = field.Source with { WorkflowDefinitionId = Guid.NewGuid(), WorkflowVersionId = Guid.NewGuid() };
        var remote = field with { Id = "remote", Source = remotePin, Selector = new("BusinessKey", remotePin.WorkflowDefinitionId, remotePin.WorkflowVersionId) };
        var layout = new MoreInfoLayout([new("case", "Case", "", [field, remote])]);
        var workspace = JsonSerializer.Serialize(settings with { MoreInfo = JsonSerializer.SerializeToElement(layout, IntegrationJson.Options) }, IntegrationJson.Options);
        child.SetWorkspace(workspace);
        var root = System.Xml.Linq.XElement.Parse("""<Workflow><Activities><Activity nodeKey="start" type="Start" name="Start"/></Activities></Workflow>""");
        root.SetAttributeValue("workspaceJson", workspace);
        var xml = root.ToString();
        var compiler = new WorkflowXmlCompiler();
        compiler.Compile(xml, out var originalHash).IsSuccess.Should().BeTrue();
        child.UpdateXml(xml, originalHash, DateTime.UtcNow);

        var versions = new Mock<IWorkflowVersionRepository>();
        versions.Setup(v => v.GetByIdWithProjectionAsync(child.Id, default)).ReturnsAsync(child);
        WorkflowVersion? saved = null;
        versions.Setup(v => v.AddAsync(It.IsAny<WorkflowVersion>(), default))
            .Callback<WorkflowVersion, CancellationToken>((v, _) => saved = v).Returns(Task.CompletedTask);
        var definitions = new Mock<IWorkflowDefinitionRepository>();
        definitions.Setup(d => d.GetByIdAsync(child.WorkflowDefinitionId, default))
            .ReturnsAsync(WorkflowDefinition.Create(Guid.NewGuid(), "child", "Child", DateTime.UtcNow));
        var gate = new Mock<IWorkflowFeatureGate>();
        gate.Setup(g => g.EnsureEnabled()).Returns(Result.Success());
        var command = new CloneWorkflowVersionCommandHandler(gate.Object, definitions.Object, versions.Object, compiler);
        (await command.Handle(new(child.Id, Guid.NewGuid()), default)).IsSuccess.Should().BeTrue();

        var fields = MoreInfoLayout.Read(WorkflowWorkspaceDefinition.Read(saved!.WorkspaceJson))!.Sections.Single().Fields;
        fields[0].Source.WorkflowVersionId.Should().Be(saved.Id);
        fields[0].Placement.Should().Be(field.Placement);
        fields[1].Source.Should().Be(remotePin);
        compiler.Compile(saved.XmlContent!, out var clonedHash).Value.WorkspaceJson.Should().Be(saved.WorkspaceJson);
        clonedHash.Should().Be(saved.XmlHash).And.NotBe(originalHash);
        child.WorkspaceJson.Should().Be(workspace);
    }
}
