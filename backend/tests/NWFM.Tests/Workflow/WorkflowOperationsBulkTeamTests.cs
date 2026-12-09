namespace NWFM.Tests.Modules.Workflow;

using FluentAssertions;
using global::Workflow.Application.Workspace;
using global::Workflow.Domain.Enums;
using global::Workflow.Infrastructure.Services;
using Microsoft.EntityFrameworkCore;
using NWFM.Shared.Organization;

/// <summary>
/// Bulk team allocation from the Tasks grid: the team list holds only teams valid for every selected task,
/// and each task is assigned or returned on its own, so one failure never stops or undoes the others.
/// </summary>
public sealed partial class WorkflowRuntimeEnginePathTests
{
    private static OperationsEligibleTeam Team(Guid id, string name, int load = 0) => new(id, name, null, load);

    [Fact]
    public void CommonTeams_KeepsOnlyTeamsInEveryList_InTheFirstListsOrder()
    {
        var a = Guid.NewGuid();
        var b = Guid.NewGuid();
        var c = Guid.NewGuid();

        WorkflowOperationsBoard.CommonTeams([[Team(b, "B"), Team(a, "A"), Team(c, "C")], [Team(a, "A"), Team(b, "B")]])
            .Select(t => t.Id).Should().Equal(b, a);
        WorkflowOperationsBoard.CommonTeams([[Team(a, "A")], [Team(b, "B")]]).Should().BeEmpty("no team covers both tasks");
        WorkflowOperationsBoard.CommonTeams([]).Should().BeEmpty();
    }

    [Fact]
    public async Task EligibleTeamsFor_IsTheSingleTaskListForOneTask_AndRefusesUnknownOrTooManyTasks()
    {
        var scenario = await OperationsScenarioAsync();
        var fixture = Teams();
        var board = Board(OrgScopeSet.Unrestricted(), directory: fixture.Directory.Object, roles: fixture.Roles.Object);

        (await board.EligibleTeamsForAsync([scenario.Task.Id, scenario.Task.Id], default)).Value
            .Should().ContainSingle().Which.Id.Should().Be(fixture.Covering);
        (await board.EligibleTeamsForAsync([scenario.Task.Id, Guid.NewGuid()], default)).Error.Message.Should().Be("Task not found.");
        (await board.EligibleTeamsForAsync([], default)).IsFailure.Should().BeTrue();
        (await board.EligibleTeamsForAsync(Enumerable.Range(0, IWorkflowOperationsBoard.MaxBulkTasks + 1).Select(_ => Guid.NewGuid()).ToList(), default))
            .Error.Message.Should().Contain("at most");
    }

    [Fact]
    public async Task AssignTeamBulk_ReportsEachTask_KeepsGoingPastAFailure_AndReplaysARetry()
    {
        var scenario = await OperationsScenarioAsync();
        var fixture = Teams();
        var board = Board(OrgScopeSet.Unrestricted(), directory: fixture.Directory.Object, roles: fixture.Roles.Object);
        var actor = Guid.NewGuid();
        var missing = Guid.NewGuid();
        OperationsBulkItem[] items = [new(missing, Guid.NewGuid()), new(scenario.Task.Id, Guid.NewGuid())];

        var results = (await board.AssignTeamBulkAsync(items, fixture.Covering, "Crew is nearby", actor, default)).Value;
        results.Should().Equal(new OperationsBulkResult(missing, false, "Task not found."), new OperationsBulkResult(scenario.Task.Id, true));
        (await board.AssignTeamBulkAsync(items, fixture.Covering, "Crew is nearby", actor, default)).Value[1].Succeeded
            .Should().BeTrue("a retried batch replays the task that already applied");

        _db.ChangeTracker.Clear();
        (await _db.WorkItems.SingleAsync()).AssignedTeamId.Should().Be(fixture.Covering);
        (await _db.WorkflowEvents.CountAsync(e => e.EventType == WorkflowEventType.WorkItemAssignedToTeam)).Should().Be(1);

        var elsewhere = (await board.AssignTeamBulkAsync([new(scenario.Task.Id, Guid.NewGuid())], fixture.Elsewhere, null, actor, default)).Value.Single();
        elsewhere.Succeeded.Should().BeFalse();
        elsewhere.Error.Should().Contain("territory");
        (await board.AssignTeamBulkAsync([], fixture.Covering, null, actor, default)).IsFailure.Should().BeTrue();
    }

    [Fact]
    public async Task ClearTeamBulk_ReturnsHeldTasksToThePool_AndReportsTasksNoTeamHolds()
    {
        var scenario = await OperationsScenarioAsync();
        var fixture = Teams();
        var board = Board(OrgScopeSet.Unrestricted(), directory: fixture.Directory.Object, roles: fixture.Roles.Object);
        var actor = Guid.NewGuid();
        (await board.AssignTeamAsync(scenario.Task.Id, Guid.NewGuid(), fixture.Covering, null, actor, default)).IsSuccess.Should().BeTrue();

        (await board.ClearTeamBulkAsync([new(scenario.Task.Id, Guid.NewGuid())], actor, default)).Value.Single().Succeeded.Should().BeTrue();
        var again = (await board.ClearTeamBulkAsync([new(scenario.Task.Id, Guid.NewGuid())], actor, default)).Value.Single();
        again.Succeeded.Should().BeFalse();
        again.Error.Should().Be("This task is not held by a team.");

        _db.ChangeTracker.Clear();
        (await _db.WorkItems.SingleAsync()).AssignedTeamId.Should().BeNull();
        (await _db.WorkflowEvents.CountAsync(e => e.EventType == WorkflowEventType.WorkItemTeamCleared)).Should().Be(1);
    }
}
