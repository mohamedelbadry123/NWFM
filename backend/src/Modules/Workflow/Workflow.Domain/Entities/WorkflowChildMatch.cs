namespace Workflow.Domain.Entities;

/// <summary>Definition identity matching, deliberately stricter than execution-location coverage.</summary>
public static class WorkflowChildMatch
{
    public static WorkflowWorkspaceDefinition? ReadChild(string? json)
    {
        try { return WorkflowWorkspaceDefinition.Read(json); }
        catch (System.Text.Json.JsonException) { return null; }
    }
    public static bool SameScope(WorkflowWorkspaceDefinition? parent, WorkflowWorkspaceDefinition? child)
    {
        if (parent is not { HasScopeSettings: true, HasRequiredLocation: true, HasLegacyConflict: false }
            || child is not { HasScopeSettings: true, HasRequiredLocation: true, HasLegacyConflict: false }
            || !parent.Location.IsEmpty || !child.Location.IsEmpty) return false;
        static string Key(WorkflowOrganizationScope s) => System.Text.Json.JsonSerializer.Serialize(
            new[] { s.Level, s.Code.ToUpperInvariant(), s.ClusterCode.ToUpperInvariant(), s.CbuCode?.ToUpperInvariant() });
        return parent.OrganizationScopes!.Select(Key).ToHashSet(StringComparer.Ordinal)
            .SetEquals(child.OrganizationScopes!.Select(Key));
    }

    public static bool SameMoreInfoScope(WorkflowWorkspaceDefinition? root, WorkflowWorkspaceDefinition? source)
    {
        if (root is { HasScopeSettings: false, HasRequiredLocation: true, HasLegacyConflict: false } &&
            source is { HasScopeSettings: false, HasRequiredLocation: true, HasLegacyConflict: false })
        {
            var a = root.Location;
            var b = source.Location;
            return new[] { a.ClusterCode, a.CbuCode, a.BranchCode, a.OperationAreaCode }
                .SequenceEqual(new[] { b.ClusterCode, b.CbuCode, b.BranchCode, b.OperationAreaCode }, StringComparer.OrdinalIgnoreCase);
        }
        return SameScope(root, source);
    }

    public static bool Matches(WorkflowWorkspaceDefinition? parent, WorkflowWorkspaceDefinition? child, Guid? taskTypeId) =>
        taskTypeId is not null && child?.Kind == WorkflowWorkspaceDefinition.ChildKind
        && child.TaskTypeId == taskTypeId && SameScope(parent, child);
}
