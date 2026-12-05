using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Workflow.Application.Mapping;
using Workflow.Application.Workspace;
using Workflow.Domain.Entities;

namespace Workflow.Infrastructure.Services;

internal sealed partial class MappingSourceResolver
{
    // Lives for one detail request. Authorization for one form pin covers its fields, never a different pin or actor.
    internal sealed class MoreInfoReadAccess(Guid? rootVersionId = null)
    {
        internal Guid? RootVersionId { get; } = rootVersionId;
        internal readonly Dictionary<(Guid Organization, Guid Actor, Guid? Instance, SourceReference Pin), bool> Grants = [];
    }

    internal Task AuthorizeMoreInfoAsync(ResolvedMappingSource receipt, Guid organizationId, Guid actorId, CancellationToken ct,
        MoreInfoReadAccess? cache = null) => AuthorizeProvenanceAsync([receipt], organizationId, actorId, ct, cache ?? new());

    private async Task AuthorizeMoreInfoSourceAsync(ResolvedMappingSource entry, Guid organizationId, Guid actor, MoreInfoReadAccess cache, CancellationToken ct)
    {
        var classified = entry.Source.Kind is "FormField" or "StepMetadata";
        var pin = entry.Source with
        {
            Kind = classified ? entry.Source.Kind : "WorkflowInstance",
            NodeKey = classified || entry.Source.Kind == "WorkflowInstance" && entry.Source.NodeKey == "$instance" ? entry.Source.NodeKey : "",
            FieldKey = "",
            JsonPointer = "",
            SelectorId = null
        };
        var key = (organizationId, actor, entry.InstanceId, pin);
        if (!cache.Grants.TryGetValue(key, out var granted))
        {
            try
            {
                if (cache.RootVersionId is Guid root && entry.Source is { Kind: "WorkflowInstance", NodeKey: "$instance" })
                    await RequireSameScopeAsync(root, entry.Source.WorkflowDefinitionId, entry.Source.WorkflowVersionId, organizationId, ct);
                if (entry.InstanceId is Guid id)
                {
                    var instance = await db.WorkflowInstances.AsNoTracking().SingleOrDefaultAsync(i => i.Id == id && i.OrganizationId == organizationId, ct)
                        ?? throw new UnauthorizedAccessException("The source instance is unavailable.");
                    await AuthorizeSourceAsync(instance, pin, actor, ct);
                }
                else await AuthorizePinAsync(pin.WorkflowDefinitionId, pin.WorkflowVersionId, organizationId, actor, pin.Kind == "FormField", ct);
                granted = true;
            }
            catch (UnauthorizedAccessException) { granted = false; }
            cache.Grants.Add(key, granted);
        }
        if (!granted) throw new UnauthorizedAccessException("The stored source is outside your current permissions.");
    }

    // A group of fields using the same selector must refer to the same match even if another workflow starts during capture.
    internal sealed class MoreInfoCapture
    {
        internal readonly Dictionary<MoreInfoSelector, (WorkflowInstance? Root, List<ResolvedMappingSource> Provenance)> Selections = [];
        internal readonly Dictionary<(MoreInfoSelector? Selector, Guid Version), WorkflowInstance?> Targets = [];
    }

    internal async Task<ResolvedMappingSource> ResolveMoreInfoAsync(WorkItem item, MoreInfoField field, Guid actorId,
        CancellationToken ct, MoreInfoCapture? capture = null)
    {
        var origin = await db.WorkflowInstances.AsNoTracking().SingleAsync(i => i.Id == item.WorkflowInstanceId && i.OrganizationId == item.OrganizationId, ct);
        return await ResolveMoreInfoAsync(origin, item.ActivityInstanceId, field, actorId, ct, capture);
    }

    internal async Task<ResolvedMappingSource> ResolveMoreInfoAsync(WorkflowInstance origin, Guid activityId, MoreInfoField field,
        Guid actorId, CancellationToken ct, MoreInfoCapture? capture = null, WorkflowInstance? activeChild = null, DateTime? asOf = null)
    {
        var source = field.Source;
        if (source.Kind is not ("FormField" or "WorkflowInput" or "RoutingOutput" or "EventOutput" or "StepMetadata")
            || source.SelectorId is not null || !string.IsNullOrEmpty(source.JsonPointer))
            throw new FormatException("Invalid More Info source.");
        if (asOf is not null && field.Selector is not null)
            throw new FormatException("The historical related-workflow selection was not captured.");
        await AuthorizeAsync(origin, actorId, false, ct);
        var access = await AuthorizePinAsync(source.WorkflowDefinitionId, source.WorkflowVersionId, origin.OrganizationId, actorId, source.Kind == "FormField", ct);
        capture ??= new();
        List<ResolvedMappingSource> dependencies = [];
        WorkflowInstance? selected = null;
        if (field.Selector is { } selector)
        {
            if (!capture.Selections.TryGetValue(selector, out var choice))
            {
                selected = await SelectMoreInfoRootAsync(origin, selector, actorId, dependencies, ct);
                choice = (selected, dependencies);
                capture.Selections.Add(selector, choice);
            }
            (selected, dependencies) = choice;
        }
        var targetPin = (field.Selector, source.WorkflowVersionId);
        if (!capture.Targets.TryGetValue(targetPin, out var target))
        {
            if (field.Selector is not null)
                target = selected is null ? null : await RelatedDescendantAsync(selected, source, null, actorId, ct);
            else if (activeChild?.PinnedWorkflowVersionId == source.WorkflowVersionId)
                target = activeChild;
            else
                target = origin.PinnedWorkflowVersionId == source.WorkflowVersionId ? origin
                    : await TreeTargetAsync(activityId, origin.OrganizationId, source.WorkflowVersionId, ct);
            capture.Targets.Add(targetPin, target);
        }
        // The owning Task Type can read committed values from its exact child execution.
        // Cross-branch ambiguity and source authorization are still checked by the value resolver.
        var liveChild = activeChild is not null && target?.Id == activeChild.Id;
        var result = await ReadSourceValueAsync(source, target, origin.OrganizationId, actorId, activityId,
            access, field.Selector is not null || liveChild, ct, asOf: asOf);
        return dependencies.Count == 0 ? result : result with { Dependencies = [.. dependencies, .. result.Dependencies ?? []] };
    }

    private async Task RequireSameScopeAsync(Guid rootVersionId, Guid sourceDefinitionId, Guid sourceVersionId, Guid organizationId, CancellationToken ct)
    {
        var rows = await (from v in db.WorkflowVersions.AsNoTracking()
                          join d in db.WorkflowDefinitions on v.WorkflowDefinitionId equals d.Id
                          where d.OrganizationId == organizationId && (v.Id == rootVersionId || v.Id == sourceVersionId)
                          select new { v.Id, v.WorkflowDefinitionId, v.WorkspaceJson }).ToListAsync(ct);
        var root = rows.Find(r => r.Id == rootVersionId);
        var source = rows.Find(r => r.Id == sourceVersionId && r.WorkflowDefinitionId == sourceDefinitionId);
        if (!WorkflowChildMatch.SameMoreInfoScope(WorkflowChildMatch.ReadChild(root?.WorkspaceJson), WorkflowChildMatch.ReadChild(source?.WorkspaceJson)))
            throw new UnauthorizedAccessException("The related workflow has a different organization scope.");
    }

    private async Task<WorkflowInstance?> SelectMoreInfoRootAsync(WorkflowInstance origin, MoreInfoSelector selector, Guid actorId,
        List<ResolvedMappingSource> dependencies, CancellationToken ct)
    {
        if (selector.Mode is not ("InstanceLink" or "BusinessKey" or "CorrelationKey")
            || selector.MultipleMatches is not ("Attention" or "Latest") || selector.Mode == "InstanceLink" && string.IsNullOrWhiteSpace(selector.InputKey))
            throw new FormatException("Invalid related workflow selector.");
        await AuthorizePinAsync(selector.WorkflowDefinitionId, selector.WorkflowVersionId, origin.OrganizationId, actorId, false, ct);
        var owningRoot = origin.ParentInstanceId is null ? origin.Id : await WorkflowTreeGuard.RootAsync(db, origin.Id, ct);
        var rootVersion = owningRoot == origin.Id ? origin.PinnedWorkflowVersionId : await db.WorkflowInstances
            .Where(i => i.Id == owningRoot && i.OrganizationId == origin.OrganizationId).Select(i => i.PinnedWorkflowVersionId).SingleAsync(ct);
        await RequireSameScopeAsync(rootVersion, selector.WorkflowDefinitionId, selector.WorkflowVersionId, origin.OrganizationId, ct);
        var selectorPin = new SourceReference(selector.WorkflowDefinitionId, selector.WorkflowVersionId, "$instance", "WorkflowInstance", "Id");
        var rootReceipt = new ResolvedMappingSource("Missing", default, null, null, null, null, null, selectorPin);
        dependencies.Add(rootReceipt);
        var key = selector.Mode == "BusinessKey" ? origin.BusinessEntityId : origin.CorrelationId;
        if (selector.InputKey is { } input)
        {
            var definition = await db.WorkflowVariableDefinitions.AsNoTracking()
                .SingleOrDefaultAsync(v => v.WorkflowVersionId == origin.PinnedWorkflowVersionId && v.VariableKey == input, ct);
            if (definition is null || definition.IsSensitive) throw new UnauthorizedAccessException("The selected workflow input is unavailable.");
            var version = await db.WorkflowVersions.AsNoTracking().SingleAsync(v => v.Id == origin.PinnedWorkflowVersionId, ct);
            var inputPin = new SourceReference(version.WorkflowDefinitionId, version.Id, "$input", "WorkflowInput", input);
            dependencies.Add(new("Available", default, origin.Id, null, null, null, null, inputPin));
            var stored = await ReadWorkflowInputAsync(origin, input, true, ct);
            if (stored is not JsonElement value || value.ValueKind == JsonValueKind.Null) return null;
            key = value.ValueKind switch
            {
                JsonValueKind.String => value.GetString(),
                JsonValueKind.Number => value.GetRawText(),
                _ => throw new FormatException("A related workflow selector requires a text or numeric key.")
            };
        }
        if (string.IsNullOrWhiteSpace(key)) return null;
        WorkflowInstance? selected;
        if (selector.Mode == "InstanceLink")
        {
            if (!Guid.TryParse(key, out var id)) throw new FormatException("A workflow link must contain an instance ID.");
            selected = await db.WorkflowInstances.AsNoTracking().SingleOrDefaultAsync(i => i.Id == id && i.OrganizationId == origin.OrganizationId
                && i.ParentInstanceId == null && i.Id != owningRoot && i.PinnedWorkflowVersionId == selector.WorkflowVersionId, ct);
            if (selected is not null) await AuthorizeAsync(selected, actorId, false, ct);
        }
        else
        {
            var criteria = new FrozenRelatedCriteria("more-info", selector.WorkflowDefinitionId, selector.WorkflowVersionId,
                selector.Mode, key, null, null, DateTimeOffset.UtcNow, null, null, selector.MultipleMatches, "Attention");
            selected = await SelectRelatedAsync(criteria, origin.OrganizationId, actorId, ct, owningRoot);
        }
        if (selected is not null) dependencies[0] = rootReceipt with { State = "Available", InstanceId = selected.Id };
        return selected;
    }
}
