using NWFM.Shared.Integration.Workflow;
using NWFM.Shared.Results;
using Workflow.Application.DTOs;

namespace Workflow.Application.Workspace;

/// <summary>
/// The field activity (a root request of a main workflow) as one header: what it is, where it is and how far it got.
/// Both activity reads return it, so a page never has to combine two different views of the same request.
/// </summary>
public sealed record ActivityHeaderDto(Guid Id, Guid DefinitionId, string WorkflowName, string? WorkflowNameAr, string Status,
    WorkflowLookupItem? BusinessStatus, string? Reference, string Priority, string? DepartmentCode, string? DepartmentNameEn,
    string? DepartmentNameAr, DateTime? DueAt, string? Notes, decimal? Latitude, decimal? Longitude, string? Address,
    IReadOnlyList<WorkspaceLocationPart> Location, DateTime StartedAt, string? StartedByName, DateTime? CompletedAt, bool Editable);

/// <summary>
/// One visit of a Task Type (a main activity execution of the root): who it is and its status, nothing more.
/// <see cref="Visit"/> counts the visits of the same node, so rework reads as a second visit rather than the same one.
/// </summary>
public sealed record ActivityTaskTypeVisitDto(Guid ExecutionId, Guid? TaskTypeId, string NodeKey, string Name, int Visit, string Status,
    string? Phase, WorkflowLookupItem? BusinessStatus, DateTime StartedAt, DateTime? EndedAt, bool IsCurrent);

/// <summary>A node of the main workflow map. <see cref="Future"/> is <c>Next</c>, <c>Possible</c> or null.</summary>
public sealed record ActivityMapNodeDto(string NodeKey, string ActivityType, string Name, double X, double Y, string State, string? Future);

/// <summary>A connection of the main workflow map; the condition itself is never exposed, only that one decides it.</summary>
public sealed record ActivityMapEdgeDto(string FromNodeKey, string ToNodeKey, bool IsDefault, bool Conditional, bool Future);

/// <summary>The main workflow as designed, with where the activity is now and where it may go from there.</summary>
public sealed record ActivityMapDto(IReadOnlyList<string> CurrentNodeKeys, IReadOnlyList<ActivityMapNodeDto> Nodes, IReadOnlyList<ActivityMapEdgeDto> Edges);

/// <summary>
/// The activity overview: its header, the Task Types it has visited (current ones included) and the main workflow map.
/// <see cref="CurrentState"/> is one of <see cref="ActivityCurrentStates"/>.
/// </summary>
public sealed record ActivityOverviewDto(ActivityHeaderDto Activity, string CurrentState, IReadOnlyList<ActivityTaskTypeVisitDto> TaskTypes,
    ActivityMapDto Map);

/// <summary>
/// One task of a step: the work item with its form, whether the caller may act on it (and why not) and who holds it.
/// </summary>
public sealed record ActivityStepTaskDto(WorkItemDto Task, bool CanAct, string? DisabledReason, bool CompletionBlocked, string? AssignedTo,
    Guid? AssignedTeamId, string? AssignedTeamName, string? ClaimedByName, string? CompletedByName);

/// <summary>
/// One step execution and its tasks. <see cref="Nested"/> marks a step of a sub-workflow called inside the owner,
/// named by <see cref="ExecutionName"/>.
/// </summary>
public sealed record ActivityStepDto(Guid StepExecutionId, Guid InstanceId, string ExecutionName, bool Nested, string NodeKey, string Name,
    string Type, string Status, string? Phase, WorkflowLookupItem? BusinessStatus, DateTime StartedAt, DateTime? CompletedAt, DateTime? DueAt,
    IReadOnlyList<ActivityStepTaskDto> Tasks);

/// <summary>The sole current Task Type visit with its steps (this visit's only), their forms and its More Info.</summary>
public sealed record ActivityCurrentTaskTypeDetailDto(ActivityTaskTypeVisitDto Visit, DateTime? DueAt, TaskTypeMoreInfoDto? MoreInfo,
    IReadOnlyList<ActivityStepDto> Steps);

/// <summary>
/// The activity's current work. <see cref="CurrentTaskType"/> is set only when exactly one Task Type is current;
/// with none or several it is null and <see cref="CurrentState"/> says which. <see cref="ActivitySteps"/> are the open
/// steps the root itself owns (designs without Task Types), never a Task Type's.
/// </summary>
public sealed record ActivityCurrentTaskTypeDto(ActivityHeaderDto Activity, string CurrentState, ActivityCurrentTaskTypeDetailDto? CurrentTaskType,
    IReadOnlyList<ActivityStepDto> ActivitySteps);

public static class ActivityCurrentStates
{
    public const string None = nameof(None);
    public const string Single = nameof(Single);
    public const string Multiple = nameof(Multiple);

    public static string Of(int current) => current switch { 0 => None, 1 => Single, _ => Multiple };
}

/// <summary>What the caller's permissions allow beyond reading, decided by the host from its own policies.</summary>
public sealed record ActivityDetailAccess(bool MayAct, bool MayManage);

/// <summary>
/// The field activity reads. Only a root instance is addressed; a sub-workflow, an unknown instance and one outside the
/// caller's coverage all read as not found.
/// </summary>
public interface IWorkflowActivityDetails
{
    Task<Result<ActivityOverviewDto>> OverviewAsync(Guid instanceId, ActivityDetailAccess access, CancellationToken ct);
    Task<Result<ActivityCurrentTaskTypeDto>> CurrentTaskTypeAsync(Guid instanceId, Guid actor, ActivityDetailAccess access, CancellationToken ct);

    /// <summary>
    /// One task by its own ID: its step with that task alone, its form and what the caller may do on it, so a grid row
    /// opens exactly the form it names even while several Task Types are current. Not an activity read: no header and no
    /// Task Type panel. A task whose request is unknown or outside the caller's coverage reads as not found.
    /// </summary>
    Task<Result<ActivityStepDto>> TaskAsync(Guid workItemId, Guid actor, ActivityDetailAccess access, CancellationToken ct);
}
