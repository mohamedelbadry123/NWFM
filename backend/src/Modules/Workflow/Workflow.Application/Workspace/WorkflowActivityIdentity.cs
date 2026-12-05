using NWFM.Shared.Results;
using Workflow.Application.Integrations;

namespace Workflow.Application.Workspace;

internal static class WorkflowActivityIdentity
{
    internal static Error? ChangeError(string? original, string? proposed)
    {
        var saved = SavedActivity(original);
        return saved is not null && saved != SavedActivity(proposed)
            ? new Error("Workflow.Activity.Immutable", "This workflow's Activity was set at creation. Create another workflow to use a different Activity.")
            : null;
    }

    // Read only the identity fields so an older draft with incomplete scope data can still be repaired.
    private sealed record ActivityIdentity(string? Kind, Guid? FieldActivityTypeId, string? FieldActivityCode, string? DepartmentCode);
    private static ActivityIdentity? SavedActivity(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return null;
        try
        {
            var identity = System.Text.Json.JsonSerializer.Deserialize<ActivityIdentity>(json, IntegrationJson.Options);
            return identity is { Kind: "Main", FieldActivityTypeId: not null } ? identity : null;
        }
        catch (System.Text.Json.JsonException) { return null; }
    }
}
