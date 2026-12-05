using System.Text.Json.Nodes;

namespace Workflow.Application.Workspace;

internal static class MoreInfoDraftPins
{
    // A new version owns copies of its local nodes and variables. Related workflow pins are immutable.
    internal static string? Rebind(string? workspaceJson, Guid definitionId, Guid oldVersion, Guid draftVersion,
        bool includeTaskTypes = true)
    {
        if (workspaceJson is null || !workspaceJson.Contains("moreInfo", StringComparison.OrdinalIgnoreCase)) return workspaceJson;
        JsonNode? settings;
        try { settings = JsonNode.Parse(workspaceJson, new JsonNodeOptions { PropertyNameCaseInsensitive = true }); }
        catch (System.Text.Json.JsonException) { return workspaceJson; }
        if (settings is not JsonObject document) return workspaceJson;
        var changed = false;
        if (document["moreInfo"] is JsonObject legacy) changed = RebindLayout(legacy);
        if (!includeTaskTypes) changed = document.Remove("taskTypeMoreInfo") || changed;
        else if (document["taskTypeMoreInfo"] is JsonObject taskTypes)
            foreach (var layout in taskTypes.Select(pair => pair.Value).OfType<JsonObject>())
                changed = RebindLayout(layout) || changed;
        return changed ? settings.ToJsonString() : workspaceJson;

        bool RebindLayout(JsonObject layout)
        {
            var rebound = layout["treeRoot"] is JsonObject root && RebindPin(root);
            if (layout["sections"] is not JsonArray sections) return rebound;
            foreach (var section in sections.OfType<JsonObject>())
            {
                if (section["fields"] is not JsonArray fields) continue;
                foreach (var field in fields.OfType<JsonObject>())
                    if (field["selector"] is null && field["source"] is JsonObject source)
                        rebound = RebindPin(source) || rebound;
            }
            return rebound;
        }

        bool RebindPin(JsonObject pin)
        {
            if (!Guid.TryParse(pin["workflowDefinitionId"]?.ToString(), out var definition) || definition != definitionId ||
                !Guid.TryParse(pin["workflowVersionId"]?.ToString(), out var version) || version != oldVersion) return false;
            pin["workflowVersionId"] = draftVersion;
            return true;
        }
    }
}
