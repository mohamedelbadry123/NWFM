using System.Text.Json;
using System.Text.Json.Serialization;
using Workflow.Application.Integrations;
using Workflow.Application.Mapping;
using Workflow.Domain.Entities;

namespace Workflow.Application.Workspace;

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record MoreInfoLayout(IReadOnlyList<MoreInfoSection> Sections, MappingTreePin? TreeRoot = null)
{
    public static MoreInfoLayout? Read(WorkflowWorkspaceDefinition? settings) =>
        settings?.MoreInfo?.Deserialize<MoreInfoLayout>(IntegrationJson.Options);

    public static IReadOnlyDictionary<string, MoreInfoLayout> ReadTaskTypes(WorkflowWorkspaceDefinition? settings) =>
        settings?.TaskTypeMoreInfo?.Deserialize<Dictionary<string, MoreInfoLayout>>(IntegrationJson.Options)
        ?? new Dictionary<string, MoreInfoLayout>();

    public string? ValidateShape()
    {
        if (Sections is null || Sections.Count > 50)
            return "Provide at most 50 More Info sections.";
        var sectionIds = new HashSet<string>(StringComparer.Ordinal);
        var fieldIds = new HashSet<string>(StringComparer.Ordinal);
        foreach (var section in Sections)
        {
            if (section is null || !ValidText(section.Id, 100) || !sectionIds.Add(section.Id)
                || !ValidLabels(section.LabelEn, section.LabelAr))
                return "Each More Info section needs a unique identifier and at least one label.";
            if (section.Fields is null || section.Fields.Count == 0)
                return "Choose at least one field in each More Info section.";
            if (section.PlacementProblem() is { } placement) return placement;
            foreach (var field in section.Fields)
            {
                if (field is null || !ValidText(field.Id, 100) || !fieldIds.Add(field.Id)
                    || !ValidLabels(field.LabelEn, field.LabelAr))
                    return "Each More Info field needs a unique identifier and at least one label.";
                if (fieldIds.Count > 250) return "Choose at most 250 More Info fields.";
                if (field.Source is not { WorkflowDefinitionId: var definition, WorkflowVersionId: var version, SelectorId: null, JsonPointer: "" }
                    || definition == Guid.Empty || version == Guid.Empty || !ValidText(field.Source.NodeKey, 200)
                    || !ValidText(field.Source.FieldKey, 200) || field.Source.Kind is not ("WorkflowInput" or "FormField" or "StepMetadata" or "RoutingOutput" or "EventOutput"))
                    return "Choose a supported More Info field from the source catalog.";
                if (field.Selector is { } selector && (selector.Mode is not ("BusinessKey" or "CorrelationKey" or "InstanceLink")
                    || selector.WorkflowDefinitionId == Guid.Empty || selector.WorkflowVersionId == Guid.Empty
                    || selector.MultipleMatches is not ("Attention" or "Latest")
                    || selector.InputKey is not null && !ValidText(selector.InputKey, 200)
                    || selector.Mode == "InstanceLink" && selector.InputKey is null))
                    return "Choose a valid related workflow and match rule for each linked source.";
            }
        }
        return null;
    }

    private static bool ValidText(string? text, int max) =>
        !string.IsNullOrWhiteSpace(text) && text.Length <= max && text == text.Trim();

    private static bool ValidLabels(string? en, string? ar) =>
        (ValidText(en, 200) || ValidText(ar, 200)) &&
        (string.IsNullOrEmpty(en) || ValidText(en, 200)) && (string.IsNullOrEmpty(ar) || ValidText(ar, 200));
}

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record MoreInfoSection(string Id, string LabelEn, string LabelAr, IReadOnlyList<MoreInfoField> Fields)
{
    public string? PlacementProblem()
    {
        if (Fields is null || !Fields.Any(f => f?.Placement != null)) return null;
        var occupied = new HashSet<(int Row, int Column)>();
        foreach (var field in Fields)
        {
            if (field?.Placement is not { Row: >= 1 and <= 250, Column: >= 1 and <= 6, Span: >= 1 and <= 6 } p || p.Column + p.Span > 7)
                return "Choose a position within the six-column More Info grid for every widget.";
            for (var c = p.Column; c < p.Column + p.Span; c++)
                if (!occupied.Add((p.Row, c))) return "More Info widgets cannot overlap.";
        }
        return null;
    }
}

public sealed record MoreInfoPlacement(int Row, int Column, int Span);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record MoreInfoField(string Id, string LabelEn, string LabelAr, SourceReference Source, MoreInfoSelector? Selector = null, [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] MoreInfoPlacement? Placement = null);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record MoreInfoSelector(string Mode, Guid WorkflowDefinitionId, Guid WorkflowVersionId, string? InputKey = null,
    string MultipleMatches = "Attention");
