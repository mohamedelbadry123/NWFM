namespace NWFM.Tests.Modules.Workflow;

using global::Workflow.Application.Abstractions;
using FluentAssertions;
using global::Workflow.Application.Workspace;
using global::Workflow.Domain.Entities;
using global::Workflow.Domain.Enums;
using global::Workflow.Infrastructure.Persistence.Repositories;
using global::Workflow.Infrastructure.Services;
using Microsoft.EntityFrameworkCore;
using Moq;
using NWFM.Shared.Integration.Organization;
using NWFM.Shared.Organization;
using NWFM.Shared.Results;

/// <summary>
/// The operations read model: each workflow tab lists its root instances with the step they wait at,
/// who holds it and whether the operator may take it, and every view honours organization coverage.
/// </summary>
public sealed partial class WorkflowRuntimeEnginePathTests
{
    private WorkflowOperationsBoard Board(OrgScopeSet scope, IReadOnlyList<WorkspaceWorkflow>? catalog = null,
        IOrgDirectory? directory = null, NWFM.Shared.Integration.Workflow.IWorkflowRoleDirectory? roles = null,
        MediatR.ISender? sender = null)
    {
        var scopes = new Mock<IOrgScopeProvider>();
        scopes.Setup(s => s.GetCurrentUserScopeAsync(It.IsAny<CancellationToken>())).ReturnsAsync(scope);
        var workspace = new Mock<IWorkflowWorkspace>();
        workspace.Setup(w => w.CatalogAsync(It.IsAny<CancellationToken>())).ReturnsAsync(catalog ?? []);
        workspace.Setup(w => w.CheckLocationAsync(It.IsAny<Guid>(), It.IsAny<OrgLocation>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result.Success());
        return new WorkflowOperationsBoard(_db, new StubTenant(_orgId), scopes.Object, workspace.Object,
            directory ?? new Mock<IOrgDirectory>().Object,
            sender ?? new Mock<MediatR.ISender>().Object, roleAssignments: _assignments?.Object, roleDirectory: roles);
    }

    private Mock<IWorkflowRoleAssignments>? _assignments;

    /// <summary>A started instance whose main activity has handed its approval task to a role the member holds.</summary>
    private async Task<(Guid Definition, WorkflowInstance Root, WorkItem Task, Guid Member, Guid Outsider)> OperationsScenarioAsync()
    {
        var now = DateTime.UtcNow;
        var seeded = SeedWorkspace(now);
        var member = Guid.NewGuid();
        var outsider = Guid.NewGuid();
        var memberParticipant = WorkflowParticipant.Create(_orgId, member, "Reviewer One", "reviewer@example.test", now);
        var outsiderParticipant = WorkflowParticipant.Create(_orgId, outsider, "Someone Else", "else@example.test", now);
        _db.Participants.AddRange(memberParticipant, outsiderParticipant);
        await _db.SaveChangesAsync();

        var engine = BuildEngine(_db);
        var root = (await engine.StartAsync(_orgId, seeded.Binding.Id, "case", "ops-1", now, correlationId: "OPS-1", startedByUserId: outsider, pinnedWorkflowVersionId: seeded.Version)).Value;
        await engine.ResumeFromTimerAsync((await _db.WorkflowTimers.SingleAsync()).Id, now.AddMinutes(1));
        await engine.ResumeFromCallActivityAsync(root.Id, "activity", now.AddMinutes(1));
        var task = await _db.WorkItems.SingleAsync();
        _db.WorkItemCandidates.Add(WorkItemCandidate.Create(_orgId, task.Id, WorkItemCandidateType.Role, now, Guid.NewGuid(), null, "Operations reviewers", true));
        await _db.SaveChangesAsync();
        _assignments = new Mock<IWorkflowRoleAssignments>();
        _assignments.Setup(r => r.CanAccessAsync(It.IsAny<WorkItem>(), It.IsAny<Guid>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((WorkItem _, Guid user, CancellationToken _) => user == member);
        _assignments.Setup(r => r.AvailableAsync(It.IsAny<Guid>(), It.IsAny<Guid>(), It.IsAny<bool>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((Guid _, Guid user, bool _, CancellationToken _) => user == member ? [task] : []);
        _assignments.Setup(r => r.NamesAsync(It.IsAny<IReadOnlyCollection<Guid>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Dictionary<Guid, string> { [task.Id] = "Operations reviewers" });
        return (await SeededDefinitionAsync(seeded.Version), root, task, member, outsider);
    }

    [Fact]
    public async Task Instances_ShowTheOpenStep_ItsRole_AndWhetherTheOperatorMayTakeIt()
    {
        var scenario = await OperationsScenarioAsync();
        var board = Board(OrgScopeSet.Unrestricted());

        var forMember = (await board.InstancesAsync(scenario.Definition, new(), scenario.Member, default)).Should().ContainSingle().Subject;
        forMember.Id.Should().Be(scenario.Root.Id);
        forMember.Reference.Should().Be("OPS-1");
        forMember.StartedByName.Should().Be("Someone Else");
        var step = forMember.CurrentSteps.Should().ContainSingle().Subject;
        step.WorkItemId.Should().Be(scenario.Task.Id);
        step.AssignedTo.Should().Be("Operations reviewers");
        step.Status.Should().Be(nameof(WorkItemStatus.Pending));
        step.Eligible.Should().BeTrue();

        (await board.InstancesAsync(scenario.Definition, new(), scenario.Outsider, default)).Single().CurrentSteps.Single().Eligible.Should().BeFalse();
        (await board.InstancesAsync(scenario.Definition, new(OnlyMine: true), scenario.Member, default)).Should().ContainSingle();
        (await board.InstancesAsync(scenario.Definition, new(OnlyMine: true), scenario.Outsider, default)).Should().BeEmpty();
        (await board.InstancesAsync(scenario.Definition, new(Status: "completed"), scenario.Member, default)).Should().BeEmpty();
        (await board.InstancesAsync(Guid.NewGuid(), new(Status: "all"), scenario.Member, default)).Should().BeEmpty();
    }

    [Fact]
    public async Task EveryView_IsNarrowedToCoverage_AndHidesWhatLiesOutsideIt()
    {
        var scenario = await OperationsScenarioAsync();
        var elsewhere = Board(OrgScopeSet.FromRows([new OrgScopeRow(OrgLevels.Cbu, "R2", null)], WorkspaceHierarchy));

        (await elsewhere.InstancesAsync(scenario.Definition, new(Status: "all"), scenario.Member, default)).Should().BeEmpty();
        (await elsewhere.CanViewAsync(scenario.Root.Id, default)).Should().BeFalse();
        (await elsewhere.AudienceAsync(scenario.Root.Id, default)).Error.Message.Should().Be("Instance not found.");
        (await elsewhere.SummaryAsync(scenario.Member, default)).OpenTasks.Should().Be(0);

        var covering = Board(OrgScopeSet.FromRows([new OrgScopeRow(OrgLevels.Cbu, "R1", null)], WorkspaceHierarchy));
        (await covering.CanViewAsync(scenario.Root.Id, default)).Should().BeTrue();
    }

    [Fact]
    public async Task Audience_ListsTheRolesWhoMayTakeTheTask()
    {
        var scenario = await OperationsScenarioAsync();

        var audience = (await Board(OrgScopeSet.Unrestricted()).AudienceAsync(scenario.Root.Id, default)).Value.Should().ContainSingle().Subject;

        audience.WorkItemId.Should().Be(scenario.Task.Id);
        audience.AssignedTo.Should().Be("Operations reviewers");
        audience.ClaimedByUserId.Should().BeNull();
        audience.Candidates.Should().ContainSingle().Which.Should().Be(new OperationsCandidate(null, "Operations reviewers", "Role"));
    }

    [Fact]
    public async Task Summary_CountsInstancesPerTab_AndTheOperatorsOwnWork()
    {
        var scenario = await OperationsScenarioAsync();
        var catalog = new[] { new WorkspaceWorkflow(scenario.Definition, "Main", null, scenario.Root.PinnedWorkflowVersionId, 1, null) };

        var forMember = await Board(OrgScopeSet.Unrestricted(), catalog).SummaryAsync(scenario.Member, default);
        forMember.ActiveInstances.Should().Be(1);
        forMember.OpenTasks.Should().Be(1);
        forMember.AvailableToMe.Should().Be(1);
        forMember.ClaimedByMe.Should().Be(0);
        forMember.StartedByMe.Should().Be(0);
        forMember.Workflows.Should().ContainSingle().Which.Active.Should().Be(1);

        var forStarter = await Board(OrgScopeSet.Unrestricted(), catalog).SummaryAsync(scenario.Outsider, default);
        forStarter.StartedByMe.Should().Be(1);
        forStarter.AvailableToMe.Should().Be(0);
    }
}
