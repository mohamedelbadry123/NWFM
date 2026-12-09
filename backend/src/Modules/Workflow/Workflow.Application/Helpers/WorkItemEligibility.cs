namespace Workflow.Application.Helpers;

using NWFM.Shared.Integration.Workflow;
using NWFM.Shared.Results;
using Workflow.Application.Abstractions;
using Workflow.Application.Constants;
using Workflow.Domain.Entities;

/// <summary>
/// Who may take or act on a work item — the one rule claim, the workspace actions and the operations
/// board share, so they never disagree. A task held by a field team belongs to that team's users
/// only; otherwise the configured roles (an empty group id) or the assignment group decide.
/// </summary>
public static class WorkItemEligibility
{
    public static async Task<Result> CheckAsync(
        WorkItem item,
        Guid userId,
        Func<Guid, CancellationToken, Task<bool>> isGroupMember,
        IWorkflowRoleAssignments? roles,
        IWorkflowRoleDirectory? directory,
        CancellationToken ct)
    {
        if (item.AssignedTeamId is Guid teamId)
            return directory is not null && await directory.GetTeamIdForUserAsync(userId, ct) == teamId
                ? Result.Success()
                : Result.Failure(WorkflowErrors.WorkItem.NotAssignedTeam);
        if (item.AssignmentGroupId == Guid.Empty)
            return roles is not null && await roles.CanAccessAsync(item, userId, ct)
                ? Result.Success()
                : Result.Failure(WorkflowErrors.WorkItem.NotAssignedRole);
        return await isGroupMember(item.AssignmentGroupId, ct)
            ? Result.Success()
            : Result.Failure(WorkflowErrors.WorkItem.NotGroupMember);
    }
}
