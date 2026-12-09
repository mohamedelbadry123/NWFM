using NWFM.Shared.Integration.Workflow;
using NWFM.Shared.Organization;
using NWFM.Shared.Results;

namespace Workflow.Application.Workspace;

/// <summary>Instance counts for one published main workflow, as the operations dashboard shows them.</summary>
public sealed record OperationsWorkflowCount(Guid DefinitionId, string Name, string? NameAr, int Active, int Completed);

/// <summary>The signed-in operator's dashboard figures, all narrowed to their organization coverage.</summary>
public sealed record OperationsSummary(
    int ActiveInstances,
    int CompletedInstances,
    int StartedByMe,
    int OpenTasks,
    int AvailableToMe,
    int ClaimedByMe,
    int Overdue,
    IReadOnlyList<OperationsWorkflowCount> Workflows);

/// <summary>
/// Filters for the field-activities grid. <see cref="Status"/> is <c>active</c>, <c>completed</c>, <c>closed</c> or <c>all</c>.
/// An org code matches that unit and everything under it; the start dates are inclusive calendar days (UTC).
/// <see cref="ActivityTypeCode"/> is the Field Activity Type the request's main workflow version declares.
/// </summary>
public sealed record OperationsInstanceQuery(string? Status = null, string? Search = null, bool OnlyMine = false, int Take = 100,
    string? Priority = null, string? DepartmentCode = null, string? ClusterCode = null, string? CbuCode = null,
    string? BranchCode = null, string? OperationAreaCode = null, DateOnly? StartedFrom = null, DateOnly? StartedTo = null,
    string? ActivityTypeCode = null);

/// <summary>
/// An open task somewhere in an instance tree: the step it waits at and who holds it.
/// <see cref="BusinessStatus"/> is the step's status as the published workflow's rules set it, if any.
/// </summary>
public sealed record OperationsCurrentStep(
    Guid WorkItemId,
    Guid InstanceId,
    string StepName,
    string? Phase,
    string Status,
    string? AssignedGroup,
    Guid? ClaimedByUserId,
    string? ClaimedByName,
    DateTime? DueAt,
    bool Overdue,
    bool ClaimedByMe,
    bool Eligible,
    Guid? AssignedTeamId = null,
    string? AssignedTeamName = null,
    bool HasForm = false,
    WorkflowLookupItem? BusinessStatus = null);

/// <summary>
/// One root instance (field activity) row; <see cref="ActivityTypeCode"/> comes from its main workflow version and
/// <see cref="BusinessStatus"/> is the activity status the runtime last set on it.
/// </summary>
public sealed record OperationsInstanceRow(
    Guid Id,
    Guid DefinitionId,
    string WorkflowName,
    string Status,
    string? Reference,
    DateTime StartedAt,
    DateTime? CompletedAt,
    Guid? StartedByUserId,
    string? StartedByName,
    OrgLocation Location,
    IReadOnlyList<string> ActiveSteps,
    IReadOnlyList<OperationsCurrentStep> CurrentSteps,
    string Priority = "NORMAL",
    string? DepartmentCode = null,
    DateTime? DueAt = null,
    string? ActivityTypeCode = null,
    WorkflowLookupItem? BusinessStatus = null);

/// <summary>
/// Filters for the tasks grid, which lists work items across every request in coverage. <see cref="Status"/> is
/// <c>open</c> (pending or taken), <c>completed</c> or <c>all</c>; the org filters apply to the request a task
/// belongs to, and the due dates are inclusive calendar days (UTC).
/// </summary>
public sealed record OperationsTaskQuery(string? Status = null, string? Search = null, bool OnlyMine = false, int Take = 200,
    Guid? DefinitionId = null, string? Priority = null, string? DepartmentCode = null, string? ClusterCode = null,
    string? CbuCode = null, string? BranchCode = null, string? OperationAreaCode = null,
    DateOnly? DueFrom = null, DateOnly? DueTo = null, string? ActivityTypeCode = null);

/// <summary>
/// One task (work item) with the field activity — the root request — it belongs to. <see cref="InstanceId"/> is the
/// execution that holds the task, which is a sub-workflow of <see cref="RootInstanceId"/> for a main activity's steps;
/// <see cref="ExecutionName"/> names that sub-workflow and is null for the root's own steps.
/// </summary>
public sealed record OperationsTaskRow(
    Guid WorkItemId,
    Guid InstanceId,
    Guid RootInstanceId,
    Guid DefinitionId,
    string WorkflowName,
    string? ExecutionName,
    string? Reference,
    string RequestStatus,
    string Priority,
    string? DepartmentCode,
    OrgLocation Location,
    string StepName,
    string? Phase,
    string Status,
    string? AssignedGroup,
    Guid? ClaimedByUserId,
    string? ClaimedByName,
    Guid? AssignedTeamId,
    string? AssignedTeamName,
    DateTime? DueAt,
    bool Overdue,
    bool ClaimedByMe,
    bool Eligible,
    bool HasForm,
    DateTime CreatedAt,
    DateTime? CompletedAt,
    string? CompletedByName,
    string? ActionTaken,
    string? ActivityTypeCode = null,
    WorkflowLookupItem? BusinessStatus = null,
    WorkflowLookupItem? RequestBusinessStatus = null);

/// <summary>Someone who may act on a task, and how they qualify for it.</summary>
public sealed record OperationsCandidate(Guid? UserId, string Name, string Source);

/// <summary>Who holds an open task and everyone else who could take it.</summary>
public sealed record OperationsTaskAudience(
    Guid WorkItemId,
    Guid InstanceId,
    string StepName,
    string Status,
    string? AssignedGroup,
    Guid? ClaimedByUserId,
    string? ClaimedByName,
    IReadOnlyList<OperationsCandidate> Candidates,
    Guid? AssignedTeamId = null,
    string? AssignedTeamName = null);

/// <summary>Where a work item's media goes: the active form and the context the submission will claim it under.</summary>
public sealed record OperationsFormTarget(Guid InstanceId, Guid FormId, int VersionNo, string ContextId);

/// <summary>A field team that may hold a task: its territory covers the request and the step, and overlaps the caller's.</summary>
public sealed record OperationsEligibleTeam(Guid Id, string Name, string? Mobile, int OpenTasks);

/// <summary>One task of a bulk team action, with its own request id so a retried batch never applies twice.</summary>
public sealed record OperationsBulkItem(Guid WorkItemId, Guid RequestId);

/// <summary>What a bulk team action did to one task. A failed task does not stop the others.</summary>
public sealed record OperationsBulkResult(Guid WorkItemId, bool Succeeded, string? Error = null);

/// <summary>A request's main data as the operations application shows and edits it.</summary>
public sealed record OperationsMainData(
    Guid InstanceId,
    string Status,
    string? Reference,
    OrgLocation Location,
    string? DepartmentCode,
    string? DepartmentNameEn,
    string? DepartmentNameAr,
    string Priority,
    DateTime? DueAt,
    string? Notes,
    decimal? Latitude,
    decimal? Longitude,
    string? Address,
    bool Editable);

/// <summary>The fields an edit replaces, all of them every time.</summary>
public sealed record OperationsMainDataInput(Guid RequestId, string? Reference, OrgLocation Location, string? DepartmentCode,
    string? Priority, DateTime? DueAt, string? Notes, decimal? Latitude, decimal? Longitude, string? Address);

/// <summary>
/// The read side of the operations application: workflow tabs, their instances and the people behind
/// each open task. Every query is narrowed to the caller's organization coverage; actions stay on
/// <see cref="IWorkflowWorkspace"/> so both applications share one set of runtime rules.
/// </summary>
public interface IWorkflowOperationsBoard
{
    Task<OperationsSummary> SummaryAsync(Guid actor, CancellationToken ct);
    /// <summary>Root requests in coverage, newest first; of one main workflow when <paramref name="definitionId"/> is set.</summary>
    Task<IReadOnlyList<OperationsInstanceRow>> InstancesAsync(Guid? definitionId, OperationsInstanceQuery query, Guid actor, CancellationToken ct);

    /// <summary>How many requests each query matches, capped at the grid's row limit; one count per query, in order.</summary>
    Task<IReadOnlyList<int>> InstanceCountsAsync(IReadOnlyList<(Guid? DefinitionId, OperationsInstanceQuery Query)> queries, Guid actor, CancellationToken ct);

    /// <summary>How many tasks each query matches, capped at the grid's row limit; one count per query, in order.</summary>
    Task<IReadOnlyList<int>> TaskCountsAsync(IReadOnlyList<OperationsTaskQuery> queries, Guid actor, CancellationToken ct);
    Task<Result<IReadOnlyList<OperationsTaskAudience>>> AudienceAsync(Guid instanceId, CancellationToken ct);

    /// <summary>Tasks across every request in coverage, open and overdue first.</summary>
    Task<IReadOnlyList<OperationsTaskRow>> TasksAsync(OperationsTaskQuery query, Guid actor, CancellationToken ct);

    /// <summary>
    /// Every task of one field activity — the request tree the instance belongs to, sub-workflows included —
    /// in every status, open first. Fails as "Instance not found." outside the caller's coverage.
    /// </summary>
    Task<Result<IReadOnlyList<OperationsTaskRow>>> FieldActivityTasksAsync(Guid instanceId, Guid actor, CancellationToken ct);

    /// <summary>Whether the instance exists and lies within the caller's coverage.</summary>
    Task<bool> CanViewAsync(Guid instanceId, CancellationToken ct);

    /// <summary>Whether the work item exists and its instance lies within the caller's coverage.</summary>
    Task<bool> CanViewWorkItemAsync(Guid workItemId, CancellationToken ct);

    Task<Result<OperationsMainData>> MainDataAsync(Guid instanceId, CancellationToken ct);
    Task<Result> UpdateMainDataAsync(Guid instanceId, OperationsMainDataInput input, Guid actor, CancellationToken ct);
    Task<Result> CancelAsync(Guid instanceId, Guid requestId, string reason, Guid actor, CancellationToken ct);

    Task<Result<IReadOnlyList<OperationsEligibleTeam>>> EligibleTeamsAsync(Guid workItemId, CancellationToken ct);
    Task<Result> AssignTeamAsync(Guid workItemId, Guid requestId, Guid teamId, string? comment, Guid actor, CancellationToken ct);
    Task<Result> ClearTeamAsync(Guid workItemId, Guid requestId, Guid actor, CancellationToken ct);

    /// <summary>The most tasks one bulk team action takes.</summary>
    const int MaxBulkTasks = 100;

    /// <summary>
    /// The field teams eligible for every listed task: those whose territory covers each request and step and
    /// overlaps the caller. Fails when a task is unknown or out of coverage, or when the list is empty or too long.
    /// </summary>
    Task<Result<IReadOnlyList<OperationsEligibleTeam>>> EligibleTeamsForAsync(IReadOnlyList<Guid> workItemIds, CancellationToken ct);

    /// <summary>Hands each task to the team, one at a time under its own lock and receipt; one result per distinct task.</summary>
    Task<Result<IReadOnlyList<OperationsBulkResult>>> AssignTeamBulkAsync(IReadOnlyList<OperationsBulkItem> items, Guid teamId, string? comment, Guid actor, CancellationToken ct);

    /// <summary>Returns each task to its pool, one at a time under its own lock and receipt; one result per distinct task.</summary>
    Task<Result<IReadOnlyList<OperationsBulkResult>>> ClearTeamBulkAsync(IReadOnlyList<OperationsBulkItem> items, Guid actor, CancellationToken ct);

    /// <summary>
    /// The form the caller may fill on an open work item right now — its active form step (or single form),
    /// version and the Form Engine context its uploads must carry — when they may act on it.
    /// </summary>
    Task<Result<OperationsFormTarget>> FormTargetAsync(Guid workItemId, Guid actor, CancellationToken ct);
}
