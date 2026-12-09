namespace NWFM.Tests.Modules.Workflow;

using FluentAssertions;
using global::Workflow.Application.Helpers;
using global::Workflow.Application.Workspace;
using global::Workflow.Domain.Entities;
using global::Workflow.Domain.Enums;
using Microsoft.EntityFrameworkCore;
using Moq;
using NWFM.Shared.Exceptions;
using NWFM.Shared.Integration.Organization;
using NWFM.Shared.Integration.Workflow;
using NWFM.Shared.Organization;

/// <summary>
/// The operations application's writes: handing a step to a field team (and taking it back), and
/// editing or filtering a request by its main data. Teams are matched by territory, a team-held step
/// belongs to that team's users only, and every change is recorded in the request's history.
/// </summary>
public sealed partial class WorkflowRuntimeEnginePathTests
{
    private static readonly OrgHierarchy OpsHierarchy = OrgHierarchy.Build([("R1", "CC"), ("R2", "CC")], [("C1", "R1"), ("C2", "R2")], []);

    private sealed record TeamFixture(Guid Covering, Guid Elsewhere, Guid CrewMember, Mock<IWorkflowRoleDirectory> Roles, Mock<IOrgDirectory> Directory);

    private TeamFixture Teams()
    {
        var covering = Guid.NewGuid();
        var elsewhere = Guid.NewGuid();
        var crewMember = Guid.NewGuid();
        var directory = new Mock<IOrgDirectory>();
        directory.Setup(d => d.GetActiveTeamsAsync(It.IsAny<CancellationToken>())).ReturnsAsync(
        [
            new OrgTeamCoverage(new OrgTeamInfo(covering, "Crew R1", null, true), OrgScopeSet.FromRows([new OrgScopeRow(OrgLevels.Cbu, "R1", null)], OpsHierarchy)),
            new OrgTeamCoverage(new OrgTeamInfo(elsewhere, "Crew R2", null, true), OrgScopeSet.FromRows([new OrgScopeRow(OrgLevels.Cbu, "R2", null)], OpsHierarchy)),
        ]);
        directory.Setup(d => d.GetTeamsAsync(It.IsAny<IReadOnlyCollection<Guid>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((IReadOnlyCollection<Guid> ids, CancellationToken _) => ids.Where(id => id == covering)
                .ToDictionary(id => id, id => new OrgTeamInfo(id, "Crew R1", null, true)));
        var roles = new Mock<IWorkflowRoleDirectory>();
        roles.Setup(r => r.GetTeamIdForUserAsync(crewMember, It.IsAny<CancellationToken>())).ReturnsAsync(covering);
        roles.Setup(r => r.GetTeamMembersAsync(covering, It.IsAny<CancellationToken>()))
            .ReturnsAsync([new WorkflowTeamMember(crewMember, "crew-r1")]);
        return new(covering, elsewhere, crewMember, roles, directory);
    }

    [Fact]
    public void WorkItem_TeamAssignment_DropsTheClaim_AndAGroupReassignmentTakesItBack()
    {
        var now = DateTime.UtcNow;
        var item = WorkItem.Create(_orgId, Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), now);
        item.Claim(Guid.NewGuid(), now);
        var team = Guid.NewGuid();

        item.AssignToTeam(team, now);
        item.AssignedTeamId.Should().Be(team);
        item.Status.Should().Be(WorkItemStatus.Pending);
        item.ClaimedByUserId.Should().BeNull();

        item.Reassign(Guid.NewGuid(), now);
        item.AssignedTeamId.Should().BeNull();

        item.AssignToTeam(team, now);
        item.ClearTeam(now);
        item.AssignedTeamId.Should().BeNull();
        item.Cancel(now);
        FluentActions.Invoking(() => item.AssignToTeam(team, now)).Should().Throw<InvalidOperationException>();
    }

    [Theory]
    [InlineData(0, 0, "0, 0 is not a valid point")]
    [InlineData(91, 46, "Latitude")]
    [InlineData(24, 181, "Longitude")]
    public void Instance_MainData_RefusesAPointOffTheMap(double lat, double lng, string message)
    {
        FluentActions.Invoking(() => WorkflowInstance.ValidateMainData(null, (decimal)lat, (decimal)lng, null, null, null, null))
            .Should().Throw<DomainException>().WithMessage($"*{message}*");
    }

    [Fact]
    public void Instance_MainData_NormalizesPriority_AndRoundsTheMapPoint()
    {
        var instance = WorkflowInstance.Start(_orgId, Guid.NewGuid(), Guid.NewGuid(), "k", "b", "start", DateTime.UtcNow);
        instance.SetMainData("  REF-1 ", 24.66171234m, 46.73834567m, " Al Malaz ", "DEP", "high", null, "  ", DateTime.UtcNow);

        instance.CorrelationId.Should().Be("REF-1");
        instance.Priority.Should().Be("HIGH");
        instance.Latitude.Should().Be(24.661712m);
        instance.Longitude.Should().Be(46.738346m);
        instance.Address.Should().Be("Al Malaz");
        instance.Notes.Should().BeNull();
        FluentActions.Invoking(() => WorkflowInstance.ValidateMainData(null, null, null, null, null, "critical", null))
            .Should().Throw<DomainException>();
    }

    [Fact]
    public async Task Eligibility_TeamHeldTask_BelongsToTheTeamOnly()
    {
        var item = WorkItem.Create(_orgId, Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), DateTime.UtcNow);
        var fixture = Teams();
        Task<bool> Member(Guid _, CancellationToken __) => Task.FromResult(true);

        (await WorkItemEligibility.CheckAsync(item, Guid.NewGuid(), Member, null, fixture.Roles.Object, default)).IsSuccess.Should().BeTrue();
        item.AssignToTeam(fixture.Covering, DateTime.UtcNow);
        (await WorkItemEligibility.CheckAsync(item, Guid.NewGuid(), Member, null, fixture.Roles.Object, default)).Error.Code
            .Should().Be("Workflow.WorkItem.NotAssignedTeam");
        (await WorkItemEligibility.CheckAsync(item, fixture.CrewMember, Member, null, fixture.Roles.Object, default)).IsSuccess.Should().BeTrue();
    }

    [Fact]
    public async Task EligibleTeams_AreThoseCoveringTheRequest_AndOverlappingTheCaller()
    {
        var scenario = await OperationsScenarioAsync();
        var fixture = Teams();

        var teams = (await Board(OrgScopeSet.Unrestricted(), directory: fixture.Directory.Object, roles: fixture.Roles.Object)
            .EligibleTeamsAsync(scenario.Task.Id, default)).Value;
        teams.Should().ContainSingle().Which.Id.Should().Be(fixture.Covering);

        var callerElsewhere = Board(OrgScopeSet.FromRows([new OrgScopeRow(OrgLevels.Cbu, "R2", null)], OpsHierarchy),
            directory: fixture.Directory.Object, roles: fixture.Roles.Object);
        (await callerElsewhere.EligibleTeamsAsync(scenario.Task.Id, default)).IsFailure.Should().BeTrue("the request is outside the caller's coverage");
    }

    [Fact]
    public async Task AssignTeam_HandsTheStepToTheCrew_RecordsIt_AndReturnToPoolRestoresTheGroup()
    {
        var scenario = await OperationsScenarioAsync();
        var fixture = Teams();
        var board = Board(OrgScopeSet.Unrestricted(), directory: fixture.Directory.Object, roles: fixture.Roles.Object);
        var actor = Guid.NewGuid();

        (await board.AssignTeamAsync(scenario.Task.Id, Guid.NewGuid(), fixture.Elsewhere, null, actor, default)).Error.Message
            .Should().Contain("territory");
        var request = Guid.NewGuid();
        (await board.AssignTeamAsync(scenario.Task.Id, request, fixture.Covering, "Crew is nearby", actor, default)).IsSuccess.Should().BeTrue();
        (await board.AssignTeamAsync(scenario.Task.Id, request, fixture.Covering, "Crew is nearby", actor, default)).IsSuccess
            .Should().BeTrue("a retried request is a replay, not a second assignment");

        _db.ChangeTracker.Clear();
        (await _db.WorkItems.SingleAsync()).AssignedTeamId.Should().Be(fixture.Covering);
        (await _db.Participants.AnyAsync(p => p.UserId == fixture.CrewMember)).Should().BeTrue("a crew member must be a participant to claim");
        (await _db.WorkflowEvents.CountAsync(e => e.EventType == WorkflowEventType.WorkItemAssignedToTeam)).Should().Be(1);

        var forMember = (await Board(OrgScopeSet.Unrestricted(), directory: fixture.Directory.Object, roles: fixture.Roles.Object)
            .InstancesAsync(scenario.Definition, new(), scenario.Member, default)).Single().CurrentSteps.Single();
        forMember.Eligible.Should().BeFalse("the group no longer holds the step");
        forMember.AssignedTeamName.Should().Be("Crew R1");
        (await Board(OrgScopeSet.Unrestricted(), directory: fixture.Directory.Object, roles: fixture.Roles.Object)
            .InstancesAsync(scenario.Definition, new(), fixture.CrewMember, default)).Single().CurrentSteps.Single().Eligible.Should().BeTrue();
        var audience = (await Board(OrgScopeSet.Unrestricted(), directory: fixture.Directory.Object, roles: fixture.Roles.Object)
            .AudienceAsync(scenario.Root.Id, default)).Value.Single();
        audience.AssignedTeamName.Should().Be("Crew R1");
        audience.Candidates.Should().ContainSingle().Which.Should().Be(new OperationsCandidate(fixture.CrewMember, "crew-r1", "Team"));

        (await Board(OrgScopeSet.Unrestricted(), directory: fixture.Directory.Object, roles: fixture.Roles.Object)
            .ClearTeamAsync(scenario.Task.Id, Guid.NewGuid(), actor, default)).IsSuccess.Should().BeTrue();
        _db.ChangeTracker.Clear();
        (await _db.WorkItems.SingleAsync()).AssignedTeamId.Should().BeNull();
        (await _db.WorkflowEvents.CountAsync(e => e.EventType == WorkflowEventType.WorkItemTeamCleared)).Should().Be(1);
    }

    [Fact]
    public async Task UpdateMainData_ReplacesTheFields_RecordsWhatChanged_AndFiltersFindIt()
    {
        var scenario = await OperationsScenarioAsync();
        var board = Board(OrgScopeSet.Unrestricted());
        var actor = Guid.NewGuid();
        var due = DateTime.UtcNow.AddDays(3);

        var result = await board.UpdateMainDataAsync(scenario.Root.Id, new OperationsMainDataInput(Guid.NewGuid(), "OPS-9",
            new OrgLocation("CC", "R1", "C1"), "DEP-1", "urgent", due, "Gate code 1234", 24.6617m, 46.7383m, "Al Malaz"), actor, default);
        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Message : "");

        _db.ChangeTracker.Clear();
        var main = (await board.MainDataAsync(scenario.Root.Id, default)).Value;
        main.Reference.Should().Be("OPS-9");
        main.Priority.Should().Be("URGENT");
        main.DepartmentCode.Should().Be("DEP-1");
        main.Latitude.Should().Be(24.6617m);
        main.Notes.Should().Be("Gate code 1234");
        main.Editable.Should().BeTrue();
        var history = await _db.WorkflowEvents.SingleAsync(e => e.EventType == WorkflowEventType.InstanceUpdated);
        history.PayloadJson.Should().Contain("OPS-9").And.Contain("priority");

        (await board.InstancesAsync(scenario.Definition, new(Priority: "URGENT", DepartmentCode: "DEP-1", CbuCode: "R1"), scenario.Member, default))
            .Should().ContainSingle();
        (await board.InstancesAsync(scenario.Definition, new(Priority: "LOW"), scenario.Member, default)).Should().BeEmpty();
        (await board.InstancesAsync(scenario.Definition, new(CbuCode: "R2"), scenario.Member, default)).Should().BeEmpty();
        var today = DateOnly.FromDateTime(scenario.Root.StartedAt);
        (await board.InstancesAsync(scenario.Definition, new(StartedFrom: today, StartedTo: today), scenario.Member, default)).Should().ContainSingle();
        (await board.InstancesAsync(scenario.Definition, new(StartedFrom: today.AddDays(1)), scenario.Member, default)).Should().BeEmpty();
    }

    [Fact]
    public async Task UpdateMainData_RefusesARequestOutsideTheCallersCoverage()
    {
        var scenario = await OperationsScenarioAsync();
        var elsewhere = Board(OrgScopeSet.FromRows([new OrgScopeRow(OrgLevels.Cbu, "R2", null)], OpsHierarchy));

        (await elsewhere.UpdateMainDataAsync(scenario.Root.Id, new OperationsMainDataInput(Guid.NewGuid(), "X",
            new OrgLocation("CC", "R2"), null, null, null, null, null, null, null), Guid.NewGuid(), default)).Error.Message
            .Should().Be("Instance not found.");
    }
}
