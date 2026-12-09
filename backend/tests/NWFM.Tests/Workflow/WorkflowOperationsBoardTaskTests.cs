namespace NWFM.Tests.Modules.Workflow;

using FluentAssertions;
using global::Workflow.Domain.Enums;
using Microsoft.EntityFrameworkCore;
using NWFM.Shared.Organization;

/// <summary>
/// The tasks views of the operations read model: the Tasks page lists work items across requests, each with the
/// field activity (root request) it belongs to, and the field-activity popup lists every task of one request tree.
/// </summary>
public sealed partial class WorkflowRuntimeEnginePathTests
{
    [Fact]
    public async Task Tasks_ListTheOpenTask_WithItsFieldActivity_AndWhetherTheOperatorMayTakeIt()
    {
        var scenario = await OperationsScenarioAsync();
        var board = Board(OrgScopeSet.Unrestricted());

        var row = (await board.TasksAsync(new(), scenario.Member, default)).Should().ContainSingle().Subject;
        row.WorkItemId.Should().Be(scenario.Task.Id);
        row.RootInstanceId.Should().Be(scenario.Root.Id);
        row.DefinitionId.Should().Be(scenario.Definition);
        row.Reference.Should().Be("OPS-1");
        row.AssignedGroup.Should().Be("Operations reviewers");
        row.Status.Should().Be(nameof(WorkItemStatus.Pending));
        row.Eligible.Should().BeTrue();
        row.CompletedAt.Should().BeNull();

        (await board.TasksAsync(new(OnlyMine: true), scenario.Member, default)).Should().ContainSingle();
        (await board.TasksAsync(new(OnlyMine: true), scenario.Outsider, default)).Should().BeEmpty();
        (await board.TasksAsync(new(Status: "completed"), scenario.Member, default)).Should().BeEmpty();
        (await board.TasksAsync(new(DefinitionId: scenario.Definition), scenario.Member, default)).Should().ContainSingle();
        (await board.TasksAsync(new(DefinitionId: Guid.NewGuid()), scenario.Member, default)).Should().BeEmpty();
        (await board.TasksAsync(new(Search: "OPS"), scenario.Member, default)).Should().ContainSingle();
        (await board.TasksAsync(new(Search: "nothing-like-it"), scenario.Member, default)).Should().BeEmpty();
    }

    [Fact]
    public async Task Tasks_FollowTheStatusFilter_AndKeepWhoCompletedIt()
    {
        var scenario = await OperationsScenarioAsync();
        var item = await _db.WorkItems.SingleAsync();
        var now = DateTime.UtcNow;
        item.Claim(scenario.Member, now);
        item.Complete(scenario.Member, "APPROVE", now.AddMinutes(5));
        await _db.SaveChangesAsync();
        var board = Board(OrgScopeSet.Unrestricted());

        (await board.TasksAsync(new(), scenario.Member, default)).Should().BeEmpty();
        var done = (await board.TasksAsync(new(Status: "completed"), scenario.Member, default)).Should().ContainSingle().Subject;
        done.Status.Should().Be(nameof(WorkItemStatus.Completed));
        done.CompletedByName.Should().Be("Reviewer One");
        done.ActionTaken.Should().Be("APPROVE");
        done.Overdue.Should().BeFalse();
        done.Eligible.Should().BeFalse();
        (await board.TasksAsync(new(Status: "all"), scenario.Member, default)).Should().ContainSingle();
    }

    [Fact]
    public async Task FieldActivityTasks_ListEveryTaskOfTheRequestTree_AndStayInsideCoverage()
    {
        var scenario = await OperationsScenarioAsync();
        var board = Board(OrgScopeSet.Unrestricted());

        var tasks = (await board.FieldActivityTasksAsync(scenario.Root.Id, scenario.Member, default)).Value;
        tasks.Should().ContainSingle().Which.WorkItemId.Should().Be(scenario.Task.Id);

        // A sub-workflow's id (or the root's own) opens the same field activity.
        var holder = scenario.Task.WorkflowInstanceId;
        (await board.FieldActivityTasksAsync(holder, scenario.Member, default)).Value
            .Should().ContainSingle().Which.RootInstanceId.Should().Be(scenario.Root.Id);

        var elsewhere = Board(OrgScopeSet.FromRows([new OrgScopeRow(OrgLevels.Cbu, "R2", null)], WorkspaceHierarchy));
        (await elsewhere.FieldActivityTasksAsync(scenario.Root.Id, scenario.Member, default)).Error.Message.Should().Be("Instance not found.");
        (await elsewhere.TasksAsync(new(Status: "all"), scenario.Member, default)).Should().BeEmpty();
    }
}
