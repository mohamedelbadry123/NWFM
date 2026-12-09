namespace NWFM.Shared.Integration.Workflow;

/// <summary>Read-only access to existing identity roles. Workflow assignments never grant account roles.</summary>
public interface IWorkflowRoleDirectory
{
    Task<IReadOnlyList<WorkflowLookupItem>> ListAsync(CancellationToken ct);
    Task<IReadOnlyList<Guid>> GetRoleIdsForUserAsync(Guid userId, CancellationToken ct);
    Task<IReadOnlyList<Guid>> GetUserIdsForRolesAsync(IReadOnlyCollection<Guid> roleIds, CancellationToken ct);
    Task<NWFM.Shared.Organization.OrgScopeSet?> GetScopeForUserAsync(Guid userId, CancellationToken ct);

    /// <summary>The active field team the user belongs to (a crew member or the team's own login), if any.</summary>
    Task<Guid?> GetTeamIdForUserAsync(Guid userId, CancellationToken ct) => Task.FromResult<Guid?>(null);

    /// <summary>The usable accounts of an active field team: its login and its members.</summary>
    Task<IReadOnlyList<WorkflowTeamMember>> GetTeamMembersAsync(Guid teamId, CancellationToken ct) =>
        Task.FromResult<IReadOnlyList<WorkflowTeamMember>>([]);
}

public sealed record WorkflowTeamMember(Guid UserId, string Name);
