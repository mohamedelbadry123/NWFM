namespace Workflow.Application.DTOs;

using System.Text.Json.Serialization;
using Workflow.Domain.Enums;

public sealed record WorkItemDto(
    Guid Id,
    Guid WorkflowInstanceId,
    Guid ActivityInstanceId,
    Guid OrganizationId,
    Guid AssignmentGroupId,
    string? AssignmentGroupName,
    Guid? ClaimedByUserId,
    DateTime? ClaimedAt,
    Guid? CompletedByUserId,
    DateTime? CompletedAt,
    DateTime? DueAt,
    WorkItemStatus Status,
    string? ActionTaken,
    string? CommentText,
    DateTime CreatedAt,
    DateTime UpdatedAt,
    string? RequestNumber = null,
    string? ServiceNameEn = null,
    string? ServiceNameAr = null,
    DateTime? RequestDate = null,
    string? CurrentStepNameEn = null,
    string? CurrentStepNameAr = null,
    int? SlaDurationMinutes = null,
    int? RemainingSlaMinutes = null,
    string? OriginalGroupName = null,
    IReadOnlyList<ActivityOutcomeDefinitionDto>? AvailableOutcomes = null,
    IReadOnlyList<Workflow.Application.Helpers.WorkflowTaskField>? FormFields = null,
    IReadOnlyDictionary<string, object?>? FormValues = null,
    string? InstructionsEn = null, string? InstructionsAr = null,
    WorkflowSelectedFormDto? SelectedForm = null,
    Guid? FormVisitId = null, string? ActiveFormStepId = null,
    IReadOnlyList<Workflow.Application.Workspace.ActivityFormStep>? FormSteps = null,
    IReadOnlyList<WorkflowFormVisitDto>? FormHistory = null,
    Workflow.Application.Mapping.StepMappingSnapshot? MappingSnapshot = null,
    Guid? FormReceiptKey = null,
    Guid? FormDraftKey = null,
    // Set only by the Operations detail reads; left out of every other caller's JSON, which therefore stays as it was.
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<WorkflowFormPreviewDto>? FormPreviews = null);

/// <summary>
/// A form step bound to the task's pinned node, for a read-only preview: the version's schema only, never answers, a
/// draft or a submission. <see cref="SchemaJson"/> is null when that version is not available.
/// </summary>
public sealed record WorkflowFormPreviewDto(string StepId, Guid FormId, int VersionNo, string? SchemaJson);

public sealed record WorkflowSelectedFormDto(Guid FormId, int VersionNo, string? SchemaJson, Guid? VisitId = null, string? StepId = null);

public sealed record WorkflowFormVisitDto(Guid VisitId, string StepId, Guid FormId, int VersionNo, Guid SubmissionId,
    DateTime SubmittedAt, string? RuleId, Workflow.Application.Workspace.FormRouteDestination Destination,
    IReadOnlyDictionary<string, object?> Answers, string? SchemaJson);
