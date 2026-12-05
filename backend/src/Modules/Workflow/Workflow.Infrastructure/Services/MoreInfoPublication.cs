using System.Text.Json;
using Workflow.Application.Mapping;
using Workflow.Application.Workspace;
using Workflow.Domain.Entities;
using Workflow.Domain.Enums;

namespace Workflow.Infrastructure.Services;

internal static class MoreInfoPublication
{
    internal static async Task<string?> ValidateAsync(WorkflowVersion version, WorkflowWorkspaceDefinition settings,
        IDesignerMappingCatalog? catalogs, CancellationToken ct, MappingTreePin? publishingParent = null)
    {
        MoreInfoLayout? layout;
        try { layout = MoreInfoLayout.Read(settings); }
        catch (JsonException) { return "More Info has an invalid layout or source reference."; }
        if (layout is null) return null;
        return await ValidateLayoutAsync(version, settings, layout, catalogs, ct, publishingParent);
    }

    internal static async Task<string?> ValidateLayoutAsync(WorkflowVersion version, WorkflowWorkspaceDefinition settings,
        MoreInfoLayout layout, IDesignerMappingCatalog? catalogs, CancellationToken ct, MappingTreePin? publishingParent = null,
        WorkflowVersion? owningVersion = null)
    {
        if (layout.ValidateShape() is { } problem) return problem;
        if (owningVersion is not null && layout.Sections.Any(section =>
            string.IsNullOrWhiteSpace(section.LabelEn) || string.IsNullOrWhiteSpace(section.LabelAr)))
            return "Provide both English and Arabic names for each Task Type More Info section.";
        if (layout.Sections.Count == 0) return null;
        if (settings is not { Kind: WorkflowWorkspaceDefinition.ChildKind, IsHierarchical: true, ParentDefinitionId: not null, TaskTypeId: not null })
            return "Configure More Info on the Task Type's child workflow.";
        if (layout.TreeRoot is { } tree && (tree.WorkflowDefinitionId != settings.ParentDefinitionId || tree.WorkflowVersionId == Guid.Empty
            || publishingParent is not null && tree != publishingParent))
            return "Select sources from the owning main workflow version.";
        if (catalogs is null) return "The More Info source catalog is unavailable.";
        if (layout.TreeRoot is { } parent &&
            !(await catalogs.MoreInfoParentsAsync(version.WorkflowDefinitionId, version.Id, ct))
                .Any(choice => choice.DefinitionId == parent.WorkflowDefinitionId && choice.VersionId == parent.WorkflowVersionId))
            return "The selected main workflow version does not own this Task Type's child workflow.";

        var ownPin = new MappingTreePin(version.WorkflowDefinitionId, version.Id);
        var fields = layout.Sections.SelectMany(s => s.Fields).ToList();
        var relatedPins = fields.Where(f => f.Selector is not null)
            .Select(f => new MappingTreePin(f.Selector!.WorkflowDefinitionId, f.Selector.WorkflowVersionId)).Distinct().ToList();
        if (relatedPins.Count > 20) return "Choose at most 20 related workflow versions.";
        if (relatedPins.Count > 0)
        {
            var root = publishingParent ?? layout.TreeRoot ?? ownPin;
            var choices = await catalogs.MoreInfoRelatedAsync(root.WorkflowDefinitionId, root.WorkflowVersionId, ct);
            if (relatedPins.Any(pin => !choices.Any(c => c.DefinitionId == pin.WorkflowDefinitionId && c.VersionId == pin.WorkflowVersionId)))
                return "Replace the related workflow for: " + string.Join(", ", fields.Where(f => f.Selector is { } s &&
                    !choices.Any(c => c.DefinitionId == s.WorkflowDefinitionId && c.VersionId == s.WorkflowVersionId)).Select(f => f.LabelEn)) + ". Its scope or access no longer matches.";
        }

        var sources = new Dictionary<MappingTreePin, HashSet<SourceReference>>();
        var pins = relatedPins.Append(ownPin);
        if (layout.TreeRoot is { } parentPin) pins = pins.Append(parentPin);
        foreach (var pin in pins.Distinct())
        {
            var catalog = await catalogs.GetMoreInfoAsync(pin.WorkflowDefinitionId, pin.WorkflowVersionId, ct);
            if (catalog.IsFailure) return "A More Info source workflow is unavailable or outside your access.";
            sources[pin] = catalog.Value.Sources.Where(s => !s.Sensitive).Select(s => s.Reference).ToHashSet();
        }
        foreach (var field in fields)
        {
            var sourcePin = new MappingTreePin(field.Source.WorkflowDefinitionId, field.Source.WorkflowVersionId);
            if (field.Selector is null && sourcePin.WorkflowDefinitionId == ownPin.WorkflowDefinitionId && sourcePin != ownPin)
                return "Select fields from the current child workflow version.";
            // A parent may still point at an earlier child version while its next draft is being edited.
            // The child's own catalog is authoritative for its fields. Related selectors always use their pinned tree.
            var catalogPin = field.Selector is { } selector
                ? new MappingTreePin(selector.WorkflowDefinitionId, selector.WorkflowVersionId)
                : sourcePin == ownPin ? ownPin : layout.TreeRoot;
            if (catalogPin is null || !sources[catalogPin].Contains(field.Source))
                return $"Choose an available source from the selected workflow for '{field.LabelEn}'.";
            if (field.Selector is { InputKey: string key } rule &&
                !(owningVersion ?? version).Variables.Any(v => v.VariableKey == key && !v.IsSensitive &&
                    (v.DataType is VariableDataType.String or VariableDataType.Guid ||
                        rule.Mode != "InstanceLink" && v.DataType is (VariableDataType.Integer or VariableDataType.Decimal))))
                return $"Choose a compatible, non-sensitive workflow input for the match key of '{field.LabelEn}'.";
        }
        return null;
    }
}
