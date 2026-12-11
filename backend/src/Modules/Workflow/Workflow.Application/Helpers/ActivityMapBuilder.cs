namespace Workflow.Application.Helpers;

using System.Text.Json;
using Workflow.Application.Routing;
using Workflow.Application.Workspace;
using Workflow.Domain.Entities;
using Workflow.Domain.Enums;

/// <summary>
/// The main workflow map of a field activity. Where the activity is comes from its own activity executions, so parallel
/// Task Types each show as current; the instance's last written node is never used. From each current node the designed
/// connections are followed forward: a node reached only through unconditional connections is <c>Next</c>, one that
/// depends on a decision is <c>Possible</c>. Conditions themselves stay on the server.
/// </summary>
public static class ActivityMapBuilder
{
    public const string Completed = nameof(Completed);
    public const string Active = nameof(Active);
    public const string Failed = nameof(Failed);
    public const string Stopped = nameof(Stopped);
    public const string Pending = nameof(Pending);
    public const string Next = nameof(Next);
    public const string Possible = nameof(Possible);

    public static ActivityMapDto Build(WorkflowInstance root, WorkflowVersion version, IReadOnlyList<ActivityInstance> rows) =>
        Build(root, version.Activities, version.Transitions, version.DesignerJson, rows, RoutingEnabled(version.WorkspaceJson));

    /// <param name="routing">Whether the version runs typed routing (designer v4); otherwise the legacy gateway rules apply.</param>
    public static ActivityMapDto Build(WorkflowInstance root, IReadOnlyList<ActivityDefinition> activities,
        IReadOnlyList<WorkflowTransition> transitions, string? designerJson, IReadOnlyList<ActivityInstance> rows, bool routing = false)
    {
        var inProgress = root.Status is WorkflowInstanceStatus.Running or WorkflowInstanceStatus.Suspended;
        var states = activities.ToDictionary(a => a.NodeKey, a => State(root, a, rows.Where(r => r.ActivityNodeKey == a.NodeKey).ToList(), inProgress),
            StringComparer.OrdinalIgnoreCase);
        var current = activities.Where(a => states[a.NodeKey] == Active).Select(a => a.NodeKey).ToList();

        var byId = activities.ToDictionary(a => a.Id);
        var edges = transitions
            .Where(t => byId.ContainsKey(t.FromActivityDefinitionId) && byId.ContainsKey(t.ToActivityDefinitionId))
            .Select(t => (Transition: t, From: byId[t.FromActivityDefinitionId], To: byId[t.ToActivityDefinitionId]))
            .ToList();
        var outgoing = edges.GroupBy(e => e.From.NodeKey, StringComparer.OrdinalIgnoreCase)
            .ToDictionary(g => g.Key, g => g.ToList(), StringComparer.OrdinalIgnoreCase);
        var routes = edges.ToDictionary(e => e.Transition, e => Route(e.Transition, e.From, outgoing[e.From.NodeKey].Count, routing));
        bool Conditional((WorkflowTransition Transition, ActivityDefinition From, ActivityDefinition To) edge) => routes[edge.Transition] != RouteKind.Always;

        var definite = Reach(current, outgoing, edge => routes[edge.Transition] == RouteKind.Always);
        var possible = Reach(current, outgoing, edge => routes[edge.Transition] != RouteKind.Never);
        var currentSet = current.ToHashSet(StringComparer.OrdinalIgnoreCase);
        string? Future(string key) => currentSet.Contains(key) ? null : definite.Contains(key) ? Next : possible.Contains(key) ? Possible : null;

        var positions = WorkflowLiveGraphBuilder.ReadDesignerPositions(designerJson);
        var nodes = activities.Select((activity, i) =>
        {
            var (x, y) = positions.TryGetValue(activity.NodeKey, out var at) ? at
                : activity.PositionX is double px && activity.PositionY is double py ? (px, py)
                : (120d + i % 3 * 280, 100d + i / 3 * 220);
            return new ActivityMapNodeDto(activity.NodeKey, activity.ActivityType.ToString(), activity.Name, x, y,
                states[activity.NodeKey], Future(activity.NodeKey));
        }).ToList();
        var mapEdges = edges.Select(e => new ActivityMapEdgeDto(e.From.NodeKey, e.To.NodeKey, e.Transition.IsDefault, Conditional(e),
            routes[e.Transition] != RouteKind.Never
            && (currentSet.Contains(e.From.NodeKey) || possible.Contains(e.From.NodeKey)) && possible.Contains(e.To.NodeKey))).ToList();
        return new ActivityMapDto(current, nodes, mapEdges);
    }

    private enum RouteKind { Always, Conditional, Never }

    /// <summary>
    /// Whether the runtime takes a connection whenever its source is left, only on a decision, or never. Typed routing
    /// (designer v4): an all-branch Fork (ParallelGateway) starts every branch except its fallback, which it never takes;
    /// a matching Fork (InclusiveGateway) and a Condition start only matching routes, so a route is certain only when it is
    /// an Always rule that the Fork must start; a Join continues on its single exit and may take its failure route.
    /// Legacy versions start every ParallelGateway branch regardless of arrow expressions and decide everything else.
    /// </summary>
    private static RouteKind Route(WorkflowTransition edge, ActivityDefinition from, int exits, bool routing)
    {
        if (routing && from.ActivityType is ActivityType.ParallelGateway or ActivityType.InclusiveGateway
                or ActivityType.ExclusiveGateway or ActivityType.JoinGateway)
        {
            var config = ReadRouting(from.ConfigurationJson);
            if (config is null) return RouteKind.Conditional;
            return from.ActivityType switch
            {
                ActivityType.ParallelGateway => edge.TransitionKey == config.FallbackTransitionKey ? RouteKind.Never : RouteKind.Always,
                ActivityType.JoinGateway => edge.TransitionKey == config.FailureTransitionKey ? RouteKind.Conditional : RouteKind.Always,
                _ => Decided(config, edge.TransitionKey, from.ActivityType == ActivityType.InclusiveGateway)
            };
        }
        if (from.ActivityType == ActivityType.ParallelGateway) return RouteKind.Always;
        return !string.IsNullOrWhiteSpace(edge.ConditionExpression)
            || from.ActivityType is ActivityType.ExclusiveGateway or ActivityType.InclusiveGateway
            || exits > 1 ? RouteKind.Conditional : RouteKind.Always;
    }

    /// <summary>
    /// A decided route (matching Fork or Condition), mirroring <see cref="RoutingEvaluator.Evaluate"/>: the fallback runs
    /// only when no rule matched, so an Always rule rules it out (an evaluation error never takes it either). Priority
    /// (First) matching stops at the first Always rule, so rules after it never run; Unique matching with an Always rule
    /// fails on any other match, so only the Always rule can be selected. Only an Always rule of an all-matches Fork is certain.
    /// </summary>
    private static RouteKind Decided(RoutingConfiguration config, string transitionKey, bool fork)
    {
        var rules = config.Routes ?? [];
        var always = rules.FindIndex(r => r is { Always: true });
        var index = rules.FindIndex(r => r?.TransitionKey == transitionKey);
        if (index >= 0)
        {
            if (always >= 0 && index != always && (config.MatchMode == "Unique" || config.MatchMode == "First" && index > always))
                return RouteKind.Never;
            return fork && config.MatchMode == "All" && rules[index].Always ? RouteKind.Always : RouteKind.Conditional;
        }
        if (transitionKey == config.FallbackTransitionKey && always >= 0) return RouteKind.Never;
        return RouteKind.Conditional;
    }

    private static bool RoutingEnabled(string? workspaceJson)
    {
        try { return RoutingDefinition.Enabled(workspaceJson); }
        catch (Exception ex) when (ex is JsonException or InvalidOperationException or FormatException) { return false; }
    }

    private static RoutingConfiguration? ReadRouting(string? configurationJson)
    {
        try { return RoutingDefinition.Read(configurationJson); }
        catch (Exception ex) when (ex is JsonException or InvalidOperationException or FormatException) { return null; }
    }

    /// <summary>
    /// A node's state from its own executions. Pass-through nodes (start, decisions, forks) never hold the activity, so an
    /// execution of theirs left open is not a current position.
    /// </summary>
    private static string State(WorkflowInstance root, ActivityDefinition node, IReadOnlyList<ActivityInstance> rows, bool inProgress)
    {
        if (node.ActivityType == ActivityType.Start)
            return root.Status == WorkflowInstanceStatus.Pending ? Pending : Completed;
        var visited = rows.Where(r => r.Status != ActivityInstanceStatus.Pending).OrderBy(r => r.StartedAt).ThenBy(r => r.Id).ToList();
        if (visited.Count == 0) return Pending;
        var open = visited.Any(r => r.Status == ActivityInstanceStatus.Active);
        if (open && inProgress && !PassThrough(node.ActivityType)) return Active;
        var latest = visited[^1];
        if (latest.Status == ActivityInstanceStatus.Failed) return Failed;
        if (open && !inProgress && root.Status != WorkflowInstanceStatus.Completed) return Stopped;
        return Completed;
    }

    private static bool PassThrough(ActivityType type) =>
        type is ActivityType.Start or ActivityType.ExclusiveGateway or ActivityType.InclusiveGateway or ActivityType.ParallelGateway;

    private static HashSet<string> Reach(IEnumerable<string> from,
        IReadOnlyDictionary<string, List<(WorkflowTransition Transition, ActivityDefinition From, ActivityDefinition To)>> outgoing,
        Func<(WorkflowTransition Transition, ActivityDefinition From, ActivityDefinition To), bool> follow)
    {
        var reached = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var pending = new Queue<string>(from);
        while (pending.Count > 0)
        {
            var key = pending.Dequeue();
            if (!outgoing.TryGetValue(key, out var edges)) continue;
            foreach (var edge in edges.Where(follow))
                if (reached.Add(edge.To.NodeKey) && edge.To.ActivityType != ActivityType.End) pending.Enqueue(edge.To.NodeKey);
        }
        return reached;
    }
}
