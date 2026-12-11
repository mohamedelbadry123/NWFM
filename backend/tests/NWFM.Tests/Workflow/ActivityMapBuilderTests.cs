namespace NWFM.Tests.Modules.Workflow;

using FluentAssertions;
using global::Workflow.Application.Helpers;
using global::Workflow.Domain.Entities;
using global::Workflow.Domain.Enums;

/// <summary>
/// The field activity map: current positions come from the activity executions (so parallel Task Types are all
/// current), never from the instance's last written node, and the paths ahead are marked Next or Possible.
/// </summary>
public sealed class ActivityMapBuilderTests
{
    private readonly Guid _org = Guid.NewGuid();
    private readonly Guid _version = Guid.NewGuid();
    private readonly DateTime _now = DateTime.UtcNow;

    private readonly List<ActivityDefinition> _nodes = [];
    private readonly List<WorkflowTransition> _edges = [];

    public ActivityMapBuilderTests()
    {
        Node("start", ActivityType.Start); Node("fork", ActivityType.ParallelGateway);
        Node("install", ActivityType.MainActivity); Node("review", ActivityType.MainActivity);
        Node("join", ActivityType.JoinGateway); Node("decide", ActivityType.ExclusiveGateway);
        Node("close", ActivityType.MainActivity); Node("end", ActivityType.End);
        Edge("start", "fork"); Edge("fork", "install"); Edge("fork", "review");
        Edge("install", "join"); Edge("review", "join"); Edge("join", "decide");
        Edge("decide", "close", condition: "needsClosure == true"); Edge("decide", "end", isDefault: true); Edge("close", "end");
    }

    [Fact]
    public void ParallelTaskTypes_AreBothCurrent_EvenWhenTheInstanceLastWroteAnotherNode()
    {
        // The engine last wrote "review"; a stale fork execution was also left open.
        var root = Root("review");
        var rows = new[] { Row("fork"), Row("install"), Row("review") };

        var map = Build(root, rows);

        map.CurrentNodeKeys.Should().BeEquivalentTo("install", "review");
        State(map, "install").Should().Be(ActivityMapBuilder.Active);
        State(map, "review").Should().Be(ActivityMapBuilder.Active);
        State(map, "fork").Should().Be(ActivityMapBuilder.Completed, "a pass-through node never holds the activity");
        State(map, "start").Should().Be(ActivityMapBuilder.Completed);
        State(map, "close").Should().Be(ActivityMapBuilder.Pending);
    }

    [Fact]
    public void ThePathsAhead_AreNextUntilADecision_ThenPossible()
    {
        var map = Build(Root("install"), [Row("install")]);

        Future(map, "install").Should().BeNull("a current node is not ahead of itself");
        Future(map, "join").Should().Be(ActivityMapBuilder.Next);
        Future(map, "decide").Should().Be(ActivityMapBuilder.Next);
        Future(map, "close").Should().Be(ActivityMapBuilder.Possible);
        Future(map, "end").Should().Be(ActivityMapBuilder.Possible);
        Future(map, "review").Should().BeNull("a parallel branch is not reached from here");

        Edge(map, "decide", "close").Should().Match<global::Workflow.Application.Workspace.ActivityMapEdgeDto>(e => e.Conditional && e.Future);
        Edge(map, "decide", "end").Should().Match<global::Workflow.Application.Workspace.ActivityMapEdgeDto>(e => e.Conditional && e.Future && e.IsDefault);
        Edge(map, "install", "join").Should().Match<global::Workflow.Application.Workspace.ActivityMapEdgeDto>(e => !e.Conditional && e.Future);
        Edge(map, "fork", "install").Should().Match<global::Workflow.Application.Workspace.ActivityMapEdgeDto>(e => !e.Conditional && !e.Future,
            "a fork starts every branch, and its edges are behind the activity");
    }

    [Fact]
    public void Rework_ShowsTheLatestVisitAndItsPath()
    {
        var first = Row("install"); first.Complete(_now.AddMinutes(1));
        var second = Row("install", _now.AddMinutes(2));

        var map = Build(Root("decide"), [first, second]);

        map.CurrentNodeKeys.Should().Equal("install");
        State(map, "install").Should().Be(ActivityMapBuilder.Active);
    }

    [Fact]
    public void AFinishedActivity_HasNoCurrentPositionOrFuture()
    {
        var completed = Root("end"); completed.Complete(_now);
        var install = Row("install"); install.Complete(_now);
        var map = Build(completed, [install, Row("review")]);
        map.CurrentNodeKeys.Should().BeEmpty();
        map.Nodes.Should().OnlyContain(n => n.Future == null);
        State(map, "review").Should().Be(ActivityMapBuilder.Completed);

        var cancelled = Root("review"); cancelled.Cancel(_now);
        var stopped = Build(cancelled, [Row("review")]);
        stopped.CurrentNodeKeys.Should().BeEmpty();
        State(stopped, "review").Should().Be(ActivityMapBuilder.Stopped, "cancelled work did not complete");

        var failedRow = Row("install"); failedRow.Fail("child failed", _now);
        State(Build(Root("install"), [failedRow]), "install").Should().Be(ActivityMapBuilder.Failed);
    }

    [Fact]
    public void ASuspendedActivity_KeepsItsPosition()
    {
        var root = Root("install"); root.Suspend(_now);
        Build(root, [Row("install")]).CurrentNodeKeys.Should().Equal("install");
    }

    [Fact]
    public void AnAllBranchFork_StartsEveryBranchButNeverItsFallback()
    {
        ForkGraph(ActivityType.ParallelGateway,
            """{"routing":{"matchMode":"All","fallbackTransitionKey":"fork-spare","joinNodeKey":"join"}}""");

        var map = Build(Root("prep"), [Row("prep")], routing: true);

        Future(map, "fork").Should().Be(ActivityMapBuilder.Next);
        Future(map, "install").Should().Be(ActivityMapBuilder.Next);
        Future(map, "review").Should().Be(ActivityMapBuilder.Next);
        Future(map, "join").Should().Be(ActivityMapBuilder.Next);
        Future(map, "close").Should().Be(ActivityMapBuilder.Next);
        Future(map, "spare").Should().BeNull("the runtime never takes an all-branch Fork's fallback");
        Edge(map, "fork", "install").Should().Match<global::Workflow.Application.Workspace.ActivityMapEdgeDto>(e => !e.Conditional && e.Future);
        Edge(map, "fork", "spare").Should().Match<global::Workflow.Application.Workspace.ActivityMapEdgeDto>(e => e.Conditional && !e.Future);
    }

    [Fact]
    public void AMatchingFork_StartsOnlyMatchingBranches_SoConditionalPathsArePossible()
    {
        ForkGraph(ActivityType.InclusiveGateway,
            """{"routing":{"matchMode":"All","routes":[{"transitionKey":"fork-install","always":true},{"transitionKey":"fork-review"}],"fallbackTransitionKey":"fork-spare","joinNodeKey":"join"}}""");

        var map = Build(Root("prep"), [Row("prep")], routing: true);

        Future(map, "fork").Should().Be(ActivityMapBuilder.Next);
        Future(map, "install").Should().Be(ActivityMapBuilder.Next, "an Always route of a matching Fork is always started");
        Future(map, "review").Should().Be(ActivityMapBuilder.Possible, "a conditional branch depends on the decision");
        Future(map, "spare").Should().BeNull("the fallback runs only when nothing matches, and an Always route always matches");
        Future(map, "join").Should().Be(ActivityMapBuilder.Next);
        Edge(map, "fork", "review").Should().Match<global::Workflow.Application.Workspace.ActivityMapEdgeDto>(e => e.Conditional && e.Future);
        Edge(map, "fork", "install").Should().Match<global::Workflow.Application.Workspace.ActivityMapEdgeDto>(e => !e.Conditional && e.Future);
        Edge(map, "fork", "spare").Future.Should().BeFalse();
    }

    [Fact]
    public void PriorityMatching_StopsAtTheFirstAlwaysRoute()
    {
        ForkGraph(ActivityType.InclusiveGateway,
            """{"routing":{"contractVersion":2,"matchMode":"First","routes":[{"transitionKey":"fork-review","when":{"conditions":[],"groups":[]}},{"transitionKey":"fork-install","always":true},{"transitionKey":"fork-spare","when":{"conditions":[],"groups":[]}}],"joinNodeKey":"join"}}""");

        var map = Build(Root("prep"), [Row("prep")], routing: true);

        Future(map, "review").Should().Be(ActivityMapBuilder.Possible, "an earlier rule may match first");
        Future(map, "install").Should().Be(ActivityMapBuilder.Possible);
        Future(map, "spare").Should().BeNull("a rule after an Always route is never evaluated");
        Edge(map, "fork", "spare").Future.Should().BeFalse();
    }

    [Fact]
    public void AMatchingForkWithoutAlwaysRoutes_LeavesEveryBranchAndTheJoinPossible()
    {
        ForkGraph(ActivityType.InclusiveGateway,
            """{"routing":{"matchMode":"All","routes":[{"transitionKey":"fork-install"},{"transitionKey":"fork-review"}],"fallbackTransitionKey":"fork-spare","joinNodeKey":"join"}}""");

        var map = Build(Root("prep"), [Row("prep")], routing: true);

        Future(map, "fork").Should().Be(ActivityMapBuilder.Next);
        foreach (var key in new[] { "install", "review", "spare", "join", "close" })
            Future(map, key).Should().Be(ActivityMapBuilder.Possible, key + " depends on the Fork's decision");
    }

    [Fact]
    public void LegacyForks_FollowTheLegacyRuntime()
    {
        ForkGraph(ActivityType.ParallelGateway, null, spareCondition: "x == 1");
        var all = Build(Root("prep"), [Row("prep")]);
        foreach (var key in new[] { "install", "review", "spare", "join" })
            Future(all, key).Should().Be(ActivityMapBuilder.Next, "a legacy parallel gateway starts every branch, ignoring arrow expressions");

        ForkGraph(ActivityType.InclusiveGateway, null);
        var matching = Build(Root("prep"), [Row("prep")]);
        foreach (var key in new[] { "install", "review", "spare", "join" })
            Future(matching, key).Should().Be(ActivityMapBuilder.Possible);
    }

    /// <summary>prep → fork → install | review | spare → join → close → end, with the fork's type and configuration.</summary>
    private void ForkGraph(ActivityType forkType, string? forkConfiguration, string? spareCondition = null)
    {
        _nodes.Clear(); _edges.Clear();
        Node("start", ActivityType.Start); Node("prep", ActivityType.MainActivity); Node("fork", forkType);
        if (forkConfiguration is not null) _nodes.Single(n => n.NodeKey == "fork").SetPublishedConfiguration(forkConfiguration);
        Node("install", ActivityType.MainActivity); Node("review", ActivityType.MainActivity); Node("spare", ActivityType.MainActivity);
        Node("join", ActivityType.JoinGateway); Node("close", ActivityType.MainActivity); Node("end", ActivityType.End);
        if (forkConfiguration is not null)
            _nodes.Single(n => n.NodeKey == "join").SetPublishedConfiguration("""{"routing":{"waitFor":"All","remainingBranches":"Continue"}}""");
        Edge("start", "prep"); Edge("prep", "fork");
        Edge("fork", "install"); Edge("fork", "review"); Edge("fork", "spare", condition: spareCondition);
        Edge("install", "join"); Edge("review", "join"); Edge("spare", "join");
        Edge("join", "close"); Edge("close", "end");
    }

    private global::Workflow.Application.Workspace.ActivityMapDto Build(WorkflowInstance root, IReadOnlyList<ActivityInstance> rows, bool routing = false) =>
        ActivityMapBuilder.Build(root, _nodes, _edges, null, rows, routing);

    private static string State(global::Workflow.Application.Workspace.ActivityMapDto map, string key) => map.Nodes.Single(n => n.NodeKey == key).State;
    private static string? Future(global::Workflow.Application.Workspace.ActivityMapDto map, string key) => map.Nodes.Single(n => n.NodeKey == key).Future;
    private static global::Workflow.Application.Workspace.ActivityMapEdgeDto Edge(global::Workflow.Application.Workspace.ActivityMapDto map, string from, string to) =>
        map.Edges.Single(e => e.FromNodeKey == from && e.ToNodeKey == to);

    private WorkflowInstance Root(string current) =>
        WorkflowInstance.Start(_org, Guid.NewGuid(), _version, "key-" + Guid.NewGuid(), "entity", current, _now);

    private ActivityInstance Row(string key, DateTime? at = null) =>
        ActivityInstance.Start(_org, Guid.NewGuid(), key, _nodes.Single(n => n.NodeKey == key).ActivityType, key, at ?? _now);

    private void Node(string key, ActivityType type) => _nodes.Add(ActivityDefinition.Create(_version, key, type, key, _now));

    private void Edge(string from, string to, bool isDefault = false, string? condition = null) =>
        _edges.Add(WorkflowTransition.Create(_version, _nodes.Single(n => n.NodeKey == from).Id, _nodes.Single(n => n.NodeKey == to).Id,
            from + "-" + to, 0, _now, isDefault, condition));
}
