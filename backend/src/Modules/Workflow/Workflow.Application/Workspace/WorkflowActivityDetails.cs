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
    IReadOnlyList<WorkspaceLocationPart> Location, DateTime StartedAt, string? StartedByName, DateTime? CompletedAt, bool Editable,
    string? ParametersSchemaJson = null, string? ParametersJson = null);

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
/// One task of a step: the work item with its form, whether the caller may act on it (and why not) and who holds it.
/// </summary>
public sealed record ActivityStepTaskDto(WorkItemDto Task, bool CanAct, string? DisabledReason, bool CompletionBlocked, string? AssignedTo,
    Guid? AssignedTeamId, string? AssignedTeamName, string? ClaimedByName, string? CompletedByName);

/// <summary>
/// One step execution and its tasks. <see cref="Nested"/> marks a step of a sub-workflow called inside the owner,
/// named by <see cref="ExecutionName"/>. <see cref="ParentStepExecutionId"/> is the call step (<c>CallActivity</c>)
/// that started this step's run, null when the Task Type (or the request) started it; <see cref="Depth"/> counts those
/// calls. Call steps are listed too (with no tasks), so every owner in the hierarchy carries its own status.
/// </summary>
public sealed record ActivityStepDto(Guid StepExecutionId, Guid InstanceId, string ExecutionName, bool Nested, string NodeKey, string Name,
    string Type, string Status, string? Phase, WorkflowLookupItem? BusinessStatus, DateTime StartedAt, DateTime? CompletedAt, DateTime? DueAt,
    IReadOnlyList<ActivityStepTaskDto> Tasks, Guid? ParentStepExecutionId = null, int Depth = 0);

/// <summary>A Task Type's general information, from the Task Type catalog. Null on a visit whose node names no Task Type.</summary>
public sealed record ActivityTaskTypeInfoDto(Guid Id, string Code, string NameEn, string NameAr, string? DescriptionEn, string? DescriptionAr,
    bool IsActive);

/// <summary>
/// One Task Type visit in full: identity and status, the Task Type's general information, its More Info as the caller
/// may read it, and the steps this visit owns (never another visit's), nested calls included, with their tasks and forms.
/// The same shape is returned by the activity read (every visit) and the selected visit read.
/// </summary>
public sealed record ActivityTaskTypeDetailDto(ActivityTaskTypeVisitDto Visit, ActivityTaskTypeInfoDto? TaskType, DateTime? DueAt,
    TaskTypeMoreInfoDto? MoreInfo, IReadOnlyList<ActivityStepDto> Steps);

/// <summary>
/// The field activity with every Task Type visit in full (completed, repeated and parallel ones included, in start
/// order), the steps the request itself owns (all of them, not only open ones) and the main workflow map.
/// </summary>
public sealed record ActivityDetailsDto(ActivityHeaderDto Activity, string CurrentState, IReadOnlyList<ActivityTaskTypeDetailDto> TaskTypes,
    IReadOnlyList<ActivityStepDto> ActivitySteps, ActivityMapDto Map);

/// <summary>
/// One Task Type visit on its own, with the activity's header and map. <see cref="CurrentTaskTypes"/> names the visits
/// current now (identity only), so a completed visit is never presented as the current one; <see cref="TaskType"/> has
/// the same shape as in <see cref="ActivityDetailsDto"/>. Without a selector it is the sole current visit, null with
/// none or several (<see cref="CurrentState"/> says which), and <see cref="ActivitySteps"/> are the open steps the root
/// itself owns (designs without Task Types); with a selector <see cref="ActivitySteps"/> is empty. Over HTTP the
/// no-selector read keeps its agreed body (the visit under <c>currentTaskType</c>, with header and activity steps), projected
/// by the controller; only selector reads return this shape.
/// </summary>
public sealed record ActivityTaskTypeViewDto(ActivityHeaderDto Activity, string CurrentState, IReadOnlyList<ActivityTaskTypeVisitDto> CurrentTaskTypes,
    ActivityTaskTypeDetailDto? TaskType, IReadOnlyList<ActivityStepDto> ActivitySteps, ActivityMapDto Map);

/// <summary>
/// Which visit the stand-alone read shows: a visited Task Type execution of the root (<see cref="VisitId"/>), the visit
/// owning a task of the root (<see cref="WorkItemId"/>), or, with neither, the sole current one. At most one may be set.
/// </summary>
public sealed record ActivityTaskTypeSelector(Guid? VisitId = null, Guid? WorkItemId = null)
{
    public static readonly ActivityTaskTypeSelector Current = new();
    public bool IsCurrent => VisitId is null && WorkItemId is null;
}

public static class ActivityCurrentStates
{
    public const string None = nameof(None);
    public const string Single = nameof(Single);
    public const string Multiple = nameof(Multiple);

    public static string Of(int current) => current switch { 0 => None, 1 => Single, _ => Multiple };
}

public static class ActivityDetailErrors
{
    public static readonly Error NotFound = new("Workflow.Activity.NotFound", "Instance not found.");

    /// <summary>The task is one of the request's own steps: it belongs to no Task Type visit.</summary>
    public static readonly Error NoTaskType = new("Workflow.Activity.NoTaskType", "This task belongs to the request itself, not to a Task Type.");

    /// <summary>Both a visit and a task were named; the read selects by one of them only.</summary>
    public static readonly Error SelectorConflict = new("Workflow.Activity.SelectorConflict", "Select either a visit or a task, not both.");
}

/// <summary>What the caller's permissions allow beyond reading, decided by the host from its own policies.</summary>
public sealed record ActivityDetailAccess(bool MayAct, bool MayManage);

/// <summary>
/// The field activity reads. Only a root instance is addressed; a sub-workflow, an unknown instance and one outside the
/// caller's coverage all read as not found.
/// </summary>
public interface IWorkflowActivityDetails
{
    /// <summary>The activity with every Task Type visit in full and the request's own steps; the tree is read once.</summary>
    Task<Result<ActivityDetailsDto>> DetailsAsync(Guid instanceId, Guid actor, ActivityDetailAccess access, CancellationToken ct);

    /// <summary>
    /// One visit on its own, chosen by <paramref name="selector"/>; only that visit's subtree is read. A visit ID must be a
    /// visited Task Type execution of this root; a work item must be a covered task of this root, its owning visit
    /// followed through the runs' parent links (never names), and one the request itself owns fails with
    /// <see cref="ActivityDetailErrors.NoTaskType"/>. Anything else is not found, alike. Naming both fails with
    /// <see cref="ActivityDetailErrors.SelectorConflict"/>. With neither, the sole current visit, or none.
    /// </summary>
    Task<Result<ActivityTaskTypeViewDto>> TaskTypeAsync(Guid instanceId, ActivityTaskTypeSelector selector, Guid actor, ActivityDetailAccess access,
        CancellationToken ct);

    /// <summary>
    /// One task by its own ID: its step with that task alone, its form and what the caller may do on it, so a grid row
    /// opens exactly the form it names even while several Task Types are current. Not an activity read: no header and no
    /// Task Type panel. A task whose request is unknown or outside the caller's coverage reads as not found.
    /// </summary>
    Task<Result<ActivityStepDto>> TaskAsync(Guid workItemId, Guid actor, ActivityDetailAccess access, CancellationToken ct);
}
