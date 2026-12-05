using FluentAssertions;
using NWFM.Shared.Integration.Workflow;
using Workflow.Application.Workspace;

namespace NWFM.Tests.Modules.Workflow;

public sealed class WorkspaceTaskTypeDetailTests
{
    [Fact]
    public void ParallelVisitsAndRepeatedNodesKeepTheirOwnPanelsAndCurrentSteps()
    {
        var rootId = Guid.NewGuid();
        var taskTypeId = Guid.NewGuid();
        var previous = Activity("install", "MainActivity", "Completed");
        var left = Activity("install", "MainActivity", "Active");
        var right = Activity("review", "MainActivity", "Active");
        var root = new WorkspaceExecution(rootId, null, null, "Request", "Running", [previous, left, right]);
        var first = Activity("verify", "UserTask", "Active");
        var second = Activity("inspect", "UserTask", "Active");
        var done = Activity("submit", "UserTask", "Completed");
        var other = Activity("verify", "UserTask", "Active");
        WorkspaceExecution Child(WorkspaceActivity owner, params WorkspaceActivity[] steps) =>
            new(Guid.NewGuid(), rootId, owner.Id, "Child", "Running", steps);
        var call = Activity("call", "CallActivity", "Active");
        var leftChild = Child(left, first, call, done);
        var calledRun = new WorkspaceExecution(Guid.NewGuid(), leftChild.Id, call.Id, "Inspection", "Running", [second]);
        var rightChild = Child(right, other);
        var detail = new WorkspaceDetail(rootId, false, [], [root, rightChild, leftChild, calledRun], [], [], []);
        TaskTypeMoreInfoDto Panel(WorkspaceActivity visit, string state) =>
            new(taskTypeId, visit.Id, visit.Name, state, [], visit.NodeKey, visit.Status, DateTime.UtcNow, null);
        var historical = Panel(previous, "Historical");
        var live = Panel(left, "Active");

        // The reader omitted the right-hand panel for this viewer.
        var result = detail.WithTaskTypeDetails([live, historical]).Tree[0].Activities;
        result[0].MoreInfo.Should().Be(historical);
        result[0].IsCurrentTaskType.Should().BeFalse();
        result[0].CurrentSteps.Should().BeEmpty();
        result[1].MoreInfo.Should().Be(live);
        result[1].IsCurrentTaskType.Should().BeTrue();
        result[1].CurrentSteps!.Select(step => step.StepExecutionId).Should().Equal(first.Id, second.Id);
        result[1].CurrentSteps!.Select(step => step.InstanceId).Should().Equal(leftChild.Id, calledRun.Id);
        result[1].CurrentSteps!.Should().OnlyContain(step => step.BusinessStatus == first.BusinessStatus);
        result[2].MoreInfo.Should().BeNull();
        result[2].CurrentSteps!.Single().StepExecutionId.Should().Be(other.Id);

        var cancelled = detail with { Tree = [root with { Status = "Cancelled" }, rightChild, leftChild, calledRun] };
        cancelled.WithTaskTypeDetails([]).Tree[0].Activities.Should().OnlyContain(
            visit => visit.IsCurrentTaskType == false && visit.CurrentSteps!.Count == 0);
    }

    private static WorkspaceActivity Activity(string node, string type, string status) =>
        new(Guid.NewGuid(), node, node, type, status, null, DateTime.UtcNow, null, null, null, null, [],
            BusinessStatus: new WorkflowLookupItem(Guid.Empty, "READY", "Ready", "جاهز"));
}
