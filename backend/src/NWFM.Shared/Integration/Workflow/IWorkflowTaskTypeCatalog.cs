namespace NWFM.Shared.Integration.Workflow;

/// <summary>
/// A Task Type's general information as Tasks keeps it: code, names and description. Retired types are included, so a
/// visit completed before its type was retired still reads with the type it ran as.
/// </summary>
public sealed record WorkflowTaskTypeInfo(Guid Id, string Code, string NameEn, string NameAr, string? DescriptionEn, string? DescriptionAr,
    bool IsActive);

/// <summary>Read-only task classifications for workflow definitions, owned by Tasks.</summary>
public interface IWorkflowTaskTypeCatalog
{
    Task<IReadOnlyList<WorkflowLookupItem>> ListAsync(CancellationToken ct);
    Task<bool> IsActiveAsync(Guid id, CancellationToken ct);
    Task<IReadOnlyList<Guid>> FormIdsAsync(Guid id, CancellationToken ct);

    /// <summary>The named Task Types' general information, active or not, in one read; unknown IDs are left out.</summary>
    Task<IReadOnlyList<WorkflowTaskTypeInfo>> DescribeAsync(IReadOnlyCollection<Guid> ids, CancellationToken ct);
}
