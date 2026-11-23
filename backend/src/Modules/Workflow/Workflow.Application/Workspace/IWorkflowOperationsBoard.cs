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

/// <summary>Filters for one workflow tab. <see cref="Status"/> is <c>active</c>, <c>completed</c> or <c>all</c>.</summary>
public sealed record OperationsInstanceQuery(string? Status = null, string? Search = null, bool OnlyMine = false, int Take = 100);

/// <summary>An open task somewhere in an instance tree: the step it waits at and who holds it.</summary>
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
    bool Eligible);

/// <summary>One root instance row in a workflow tab.</summary>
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
    IReadOnlyList<OperationsCurrentStep> CurrentSteps);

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
    IReadOnlyList<OperationsCandidate> Candidates);

/// <summary>
/// The read side of the operations application: workflow tabs, their instances and the people behind
/// each open task. Every query is narrowed to the caller's organization coverage; actions stay on
/// <see cref="IWorkflowWorkspace"/> so both applications share one set of runtime rules.
/// </summary>
public interface IWorkflowOperationsBoard
{
    Task<OperationsSummary> SummaryAsync(Guid actor, CancellationToken ct);
    Task<IReadOnlyList<OperationsInstanceRow>> InstancesAsync(Guid definitionId, OperationsInstanceQuery query, Guid actor, CancellationToken ct);
    Task<Result<IReadOnlyList<OperationsTaskAudience>>> AudienceAsync(Guid instanceId, CancellationToken ct);

    /// <summary>Whether the instance exists and lies within the caller's coverage.</summary>
    Task<bool> CanViewAsync(Guid instanceId, CancellationToken ct);
}
