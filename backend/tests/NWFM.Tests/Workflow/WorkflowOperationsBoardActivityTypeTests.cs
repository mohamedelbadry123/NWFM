namespace NWFM.Tests.Modules.Workflow;

using FluentAssertions;
using NWFM.Shared.Organization;

/// <summary>
/// The Field activities grid lists requests across every main workflow in coverage, each with the Field Activity Type
/// its workflow version declares; both grids filter by that type, and saved tabs count what they would show.
/// </summary>
public sealed partial class WorkflowRuntimeEnginePathTests
{
    private async Task<(Guid Definition, Guid Member, Guid Outsider)> TypedScenarioAsync()
    {
        var scenario = await OperationsScenarioAsync();
        (await _db.WorkflowVersions.FindAsync(scenario.Root.PinnedWorkflowVersionId))!
            .SetWorkspace("""{"kind":"Main","schemaVersion":2,"fieldActivityCode":"LEAK-REPAIR"}""");
        await _db.SaveChangesAsync();
        return (scenario.Definition, scenario.Member, scenario.Outsider);
    }

    [Fact]
    public async Task Instances_AcrossWorkflows_CarryTheirActivityType_AndFilterByIt()
    {
        var scenario = await TypedScenarioAsync();
        var board = Board(OrgScopeSet.Unrestricted());

        var row = (await board.InstancesAsync(null, new(), scenario.Member, default)).Should().ContainSingle().Subject;
        row.DefinitionId.Should().Be(scenario.Definition);
        row.WorkflowName.Should().NotBeNullOrWhiteSpace();
        row.ActivityTypeCode.Should().Be("LEAK-REPAIR");

        (await board.InstancesAsync(null, new(ActivityTypeCode: "leak-repair"), scenario.Member, default)).Should().ContainSingle();
        (await board.InstancesAsync(null, new(ActivityTypeCode: "OTHER"), scenario.Member, default)).Should().BeEmpty();
        (await board.InstancesAsync(scenario.Definition, new(ActivityTypeCode: "LEAK-REPAIR"), scenario.Member, default)).Should().ContainSingle();
        (await board.InstancesAsync(Guid.NewGuid(), new(), scenario.Member, default)).Should().BeEmpty();
    }

    [Fact]
    public async Task Tasks_CarryTheirFieldActivitysType_AndFilterByIt()
    {
        var scenario = await TypedScenarioAsync();
        var board = Board(OrgScopeSet.Unrestricted());

        (await board.TasksAsync(new(), scenario.Member, default)).Should().ContainSingle()
            .Which.ActivityTypeCode.Should().Be("LEAK-REPAIR");
        (await board.TasksAsync(new(ActivityTypeCode: "LEAK-REPAIR"), scenario.Member, default)).Should().ContainSingle();
        (await board.TasksAsync(new(ActivityTypeCode: "OTHER"), scenario.Member, default)).Should().BeEmpty();
    }

    [Fact]
    public async Task Counts_MatchWhatEachTabWouldList()
    {
        var scenario = await TypedScenarioAsync();
        var board = Board(OrgScopeSet.Unrestricted());

        (await board.InstanceCountsAsync(
        [
            (null, new()),
            (null, new(ActivityTypeCode: "OTHER")),
            (null, new(OnlyMine: true)),
            (null, new(Status: "completed")),
        ], scenario.Member, default)).Should().Equal(1, 0, 1, 0);
        (await board.InstanceCountsAsync([(null, new(OnlyMine: true))], scenario.Outsider, default)).Should().Equal(0);

        (await board.TaskCountsAsync([new(), new(ActivityTypeCode: "OTHER"), new(OnlyMine: true)], scenario.Member, default))
            .Should().Equal(1, 0, 1);
        (await board.TaskCountsAsync([new(OnlyMine: true)], scenario.Outsider, default)).Should().Equal(0);
    }

    [Fact]
    public async Task UnreadableSettings_LeaveTheTypeEmpty_WithoutHidingTheRequest()
    {
        var scenario = await OperationsScenarioAsync();
        (await _db.WorkflowVersions.FindAsync(scenario.Root.PinnedWorkflowVersionId))!.SetWorkspace("[1,2]");
        await _db.SaveChangesAsync();
        var board = Board(OrgScopeSet.Unrestricted());

        (await board.InstancesAsync(null, new(), scenario.Member, default)).Should().ContainSingle()
            .Which.ActivityTypeCode.Should().BeNull();
        (await board.InstancesAsync(null, new(ActivityTypeCode: "LEAK-REPAIR"), scenario.Member, default)).Should().BeEmpty();
    }
}
