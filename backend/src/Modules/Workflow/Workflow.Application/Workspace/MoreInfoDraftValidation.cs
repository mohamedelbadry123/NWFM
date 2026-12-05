using System.Text.Json;
using Workflow.Application.Mapping;
using Workflow.Domain.Entities;

namespace Workflow.Application.Workspace;

internal static class MoreInfoDraftValidation
{
    internal static async Task<string?> CheckAsync(WorkflowVersion version, Models.WorkflowXmlDocument doc, IDesignerMappingCatalog? catalog, Domain.Repositories.IWorkflowVersionRepository versions, CancellationToken ct)
    {
        var json = doc.WorkspaceJson;
        if (string.IsNullOrWhiteSpace(json)) return null;
        try
        {
            var settings = WorkflowWorkspaceDefinition.Read(json);
            if (settings is null || settings.MoreInfo is null && settings.TaskTypeMoreInfo is null) return null;
            var own = new MappingTreePin(version.WorkflowDefinitionId, version.Id);
            IReadOnlyList<MappingDefinitionChoice>? related = null;
            var catalogs = new Dictionary<MappingTreePin, HashSet<SourceReference>>();
            var localChildren = new Dictionary<MappingTreePin, bool>();
            var layouts = MoreInfoLayout.ReadTaskTypes(settings).Values.ToList();
            if (MoreInfoLayout.Read(settings) is { } childLayout) layouts.Add(childLayout);
            foreach (var layout in layouts)
            {
                if (layout?.Sections is null || layout.Sections.Count > 50) return "Invalid More Info sections.";
                if (layout.TreeRoot is { } tree && tree != own && (settings.Kind != "Child" || catalog == null ||
                    !(await catalog.MoreInfoParentsAsync(own.WorkflowDefinitionId, own.WorkflowVersionId, ct))
                      .Any(c => c.DefinitionId == tree.WorkflowDefinitionId && c.VersionId == tree.WorkflowVersionId)))
                    return "Select the owning workflow for this More Info layout.";
                var fieldCount = 0;
                foreach (var section in layout.Sections)
                {
                    if (section?.Fields is null || (fieldCount += section.Fields.Count) > 250) return "Invalid More Info fields.";
                    if (section.PlacementProblem() is { } problem) return problem;
                    foreach (var field in section.Fields)
                    {
                        if (field?.Source is null) return "Choose a More Info source.";
                        var pin = layout.TreeRoot ?? own;
                        if (field.Selector is { } selector)
                        {
                            if (catalog == null) return "More Info source catalog unavailable.";
                            related ??= await catalog.MoreInfoRelatedAsync(own.WorkflowDefinitionId, own.WorkflowVersionId, ct, settings);
                            if (!related.Any(c => c.DefinitionId == selector.WorkflowDefinitionId && c.VersionId == selector.WorkflowVersionId))
                                return $"Replace the source of '{field.LabelEn}': the related workflow must have the same organization scopes and be accessible.";
                            pin = new(selector.WorkflowDefinitionId, selector.WorkflowVersionId);
                        }
                        else if (field.Source.WorkflowDefinitionId == own.WorkflowDefinitionId && field.Source.WorkflowVersionId == own.WorkflowVersionId)
                            pin = own;
                        else if (settings.Kind == "Main")
                        {
                            var source = new MappingTreePin(field.Source.WorkflowDefinitionId, field.Source.WorkflowVersionId);
                            if (!localChildren.TryGetValue(source, out var owned))
                            {
                                owned = await OwnsSubmittedChildAsync(source, own, settings, doc, versions, ct);
                                localChildren.Add(source, owned);
                            }
                            if (!owned) return $"Replace the source of '{field.LabelEn}': it is outside the current workflow tree.";
                            pin = source;
                        }
                        if (!catalogs.TryGetValue(pin, out var sources))
                        {
                            if (catalog == null) return "More Info source catalog unavailable.";
                            var result = await catalog.GetMoreInfoAsync(pin.WorkflowDefinitionId, pin.WorkflowVersionId, ct);
                            if (result.IsFailure) return "More Info source workflow unavailable.";
                            catalogs.Add(pin, sources = result.Value.Sources.Where(s => !s.Sensitive).Select(s => s.Reference).ToHashSet());
                        }
                        if (!sources.Contains(field.Source)) return $"Replace the source of '{field.LabelEn}': it is outside the selected workflow tree or your access.";
                    }
                }
            }
            return null;
        }
        catch (JsonException) { return "Invalid More Info layout or source reference."; }
    }

    // The first child binding and its More Info fields may arrive together in one parent save.
    private static async Task<bool> OwnsSubmittedChildAsync(MappingTreePin source, MappingTreePin own,
        WorkflowWorkspaceDefinition settings, Models.WorkflowXmlDocument doc, Domain.Repositories.IWorkflowVersionRepository versions, CancellationToken ct)
    {
        var child = await versions.GetByIdAsync(source.WorkflowVersionId, ct);
        var context = WorkflowChildMatch.ReadChild(child?.WorkspaceJson);
        var owner = doc.Activities.FirstOrDefault(a => a.ActivityTypeName == "MainActivity" && a.NodeKey == context?.ParentNodeKey);
        var binding = Integrations.IntegrationJson.Read<BusinessActivityConfiguration>(owner?.ConfigurationJson);
        return child?.WorkflowDefinitionId == source.WorkflowDefinitionId && context?.ParentDefinitionId == own.WorkflowDefinitionId &&
            owner != null && WorkflowChildMatch.Matches(settings, context, binding.TaskTypeId) && (binding.VersionId == null || binding.VersionId == child.Id);
    }

}
