using System.Text.Json;
using System.Text.Json.Serialization;
using NWFM.Shared.Integration.Workflow;
using Workflow.Application.DTOs;
using Workflow.Application.Integrations;
using Workflow.Application.Routing;
using Workflow.Domain.Entities;
using Workflow.Domain.Enums;

namespace Workflow.Infrastructure.Services;

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
internal sealed record TransitionStatusEffect(string? ActivityStatusCode, string? TaskTypeStatusCode);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
internal sealed record BranchStatusOutcome(string Outcome, string ActivityStatusCode);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
internal sealed record JoinStatusDecision(List<BranchStatusOutcome>? Outcomes, string? Otherwise, string? ActivityStatusCode);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
internal sealed record BusinessStatusRules(int SchemaVersion, Dictionary<string, TransitionStatusEffect>? Transitions,
    Dictionary<string, JoinStatusDecision>? Joins);

internal sealed record NodeBusinessStatuses(string? ActivityStatusCode, string? TaskTypeStatusCode, string? StepStatusCode);
internal sealed record PublishedBusinessStatuses(int SchemaVersion, Guid VersionId, string? InitialActivityStatus,
    Dictionary<string, NodeBusinessStatuses> Nodes, BusinessStatusRules? Rules,
    Dictionary<string, List<WorkflowLookupItem>> Catalog);

internal static class BusinessStatusPublication
{
    private static readonly JsonSerializerOptions RuleJson = new(IntegrationJson.Options) { AllowDuplicateProperties = false };

    internal static bool ProposesActivity(PublishedBusinessStatuses? compiled) => compiled != null &&
        (compiled.Nodes.Values.Any(n => n.ActivityStatusCode != null) ||
         compiled.Rules?.Transitions?.Values.Any(t => t.ActivityStatusCode != null) == true ||
         compiled.Rules?.Joins?.Values.Any(j => j.Otherwise == "Set" || j.Outcomes?.Count > 0) == true);

    internal static void ValidateParallelRegions(WorkflowVersion version, PublishedBusinessStatuses? snapshot,
        HashSet<string> childProposals, List<WorkflowValidationIssueDto> errors)
    {
        if ((!ProposesActivity(snapshot) && childProposals.Count == 0) || !RoutingDefinition.Enabled(version.WorkspaceJson)) return;
        var graph = RoutingDefinition.Graph(version);
        foreach (var fork in graph.Nodes.Where(n => RoutingGraphRules.IsFork(n.Type)))
        {
            if (fork.Routing?.JoinNodeKey is not string join || snapshot?.Rules?.Joins?.ContainsKey(join) == true) continue;
            var region = RoutingGraphRules.Region(graph, fork.Key, join);
            var proposes = region.Any(k => childProposals.Contains(k) || snapshot?.Nodes.GetValueOrDefault(k)?.ActivityStatusCode != null ||
                snapshot?.Rules?.Joins?.ContainsKey(k) == true) || graph.Connections.Any(e =>
                (region.Contains(e.From) || (e.From == fork.Key && e.Key != fork.Routing.FallbackTransitionKey)) &&
                snapshot?.Rules?.Transitions?.GetValueOrDefault(e.Key)?.ActivityStatusCode != null);
            if (proposes) errors.Add(new("BUSINESS_STATUS_JOIN_REQUIRED", "Configure how this join resolves branch Activity statuses.", join));
        }
    }

    internal static async Task<(PublishedBusinessStatuses? Snapshot, List<WorkflowValidationIssueDto> Errors)> CompileAsync(
        WorkflowVersion version, WorkflowWorkspaceDefinition? settings, IWorkflowReferenceData references, CancellationToken ct)
    {
        var errors = new List<WorkflowValidationIssueDto>();
        var used = new List<(string Category, string Code, string? Node, string? Edge)>();
        var nodes = new Dictionary<string, NodeBusinessStatuses>();
        void Error(string message, string? node = null, string? edge = null) =>
            errors.Add(new("BUSINESS_STATUS_INVALID", message, node, ConnectionKey: edge));
        void Use(string category, string? code, string? node = null, string? edge = null)
        {
            if (code is not null) used.Add((category, code, node, edge));
        }

        BusinessStatusRules? rules;
        try
        {
            rules = settings?.BusinessStatusRules?.Deserialize<BusinessStatusRules>(RuleJson);
            if (rules is not null && rules.SchemaVersion != 1) Error("Unsupported business status rule version.");
            Use("ActivityStatus", settings?.ActivityStatusCode);
            if (settings?.ActivityStatusCode != null && settings.Kind != "Main")
                Error("An initial Activity status belongs to the main workflow.");
            foreach (var node in version.Activities)
            {
                var config = Workflow.Application.Workspace.WorkspaceDesign.Configuration(node.ConfigurationJson);
                string? Code(string key) => config[key]?.GetValue<string>();
                var defaults = new NodeBusinessStatuses(Code("activityStatusCode"), Code("taskTypeStatusCode"), Code("stepStatusCode"));
                if (defaults == new NodeBusinessStatuses(null, null, null)) continue;
                if ((defaults.ActivityStatusCode != null || defaults.TaskTypeStatusCode != null) &&
                    (settings?.Kind != "Main" || node.ActivityType != ActivityType.MainActivity) ||
                    defaults.StepStatusCode != null && (settings?.Kind != "Child" || node.ActivityType != ActivityType.UserTask))
                    Error("Choose defaults appropriate to the Task Type or Step.", node.NodeKey);
                nodes[node.NodeKey] = defaults;
                Use("ActivityStatus", defaults.ActivityStatusCode, node.NodeKey);
                Use("TaskTypeStatus", defaults.TaskTypeStatusCode, node.NodeKey);
                Use("StepStatus", defaults.StepStatusCode, node.NodeKey);
            }
            var edges = version.Transitions.Select(t => t.TransitionKey).ToHashSet(StringComparer.Ordinal);
            foreach (var (key, effect) in rules?.Transitions ?? [])
            {
                if (!edges.Contains(key) || effect is null || effect.TaskTypeStatusCode == null && effect.ActivityStatusCode == null)
                { Error("Select an existing transition and an explicit status change.", edge: key); continue; }
                if (effect.TaskTypeStatusCode != null && settings?.Kind != "Child")
                    Error("Only a child transition can override its owning Task Type status.", edge: key);
                Use("ActivityStatus", effect.ActivityStatusCode, edge: key);
                Use("TaskTypeStatus", effect.TaskTypeStatusCode, edge: key);
            }
            foreach (var (key, join) in rules?.Joins ?? [])
            {
                if (!version.Activities.Any(n => n.NodeKey == key && n.ActivityType == ActivityType.JoinGateway) || join is null)
                { Error("Select an existing join for the branch status decision.", key); continue; }
                if (join.Otherwise is not ("Keep" or "Set") || (join.Otherwise == "Set") != (join.ActivityStatusCode != null))
                    Error("Choose what happens when no branch outcome matches.", key);
                Use("ActivityStatus", join.ActivityStatusCode, key);
                var outcomes = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                foreach (var row in join.Outcomes ?? [])
                {
                    if (row is null || string.IsNullOrWhiteSpace(row.Outcome) || string.IsNullOrWhiteSpace(row.ActivityStatusCode)
                        || !outcomes.Add(row.Outcome))
                    { Error("Each join outcome needs a unique proposed status and a resulting Activity status.", key); continue; }
                    Use("ActivityStatus", row.Outcome, key);
                    Use("ActivityStatus", row.ActivityStatusCode, key);
                }
            }
        }
        catch (Exception ex) when (ex is JsonException or InvalidOperationException or FormatException)
        {
            Error("Invalid business status configuration.");
            return (null, errors);
        }

        var catalog = new Dictionary<string, List<WorkflowLookupItem>>();
        foreach (var group in used.GroupBy(r => r.Category))
        {
            var active = (await references.ListAsync(group.Key, null, ct)).ToDictionary(item => item.Code, StringComparer.Ordinal);
            var matches = new Dictionary<string, WorkflowLookupItem>();
            foreach (var entry in group)
            {
                if (active.TryGetValue(entry.Code, out var match)) matches.TryAdd(entry.Code, match);
                else Error($"Replace {entry.Category} '{entry.Code}' with an active status from this tenant.", entry.Node, entry.Edge);
            }
            catalog.Add(group.Key, matches.Values.ToList());
        }
        if (errors.Count != 0 || used.Count == 0 && rules == null) return (null, errors);
        return (new(1, version.Id, settings?.ActivityStatusCode, nodes, rules, catalog), errors);
    }
}
