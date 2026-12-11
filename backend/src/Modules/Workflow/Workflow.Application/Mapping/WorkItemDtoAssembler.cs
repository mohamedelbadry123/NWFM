namespace Workflow.Application.Mapping;

using System.Text.Json;
using NWFM.Shared.Integration.Forms;
using Workflow.Application.Abstractions;
using Workflow.Application.Commands.ClaimWorkItem;
using Workflow.Application.DTOs;
using Workflow.Application.Helpers;
using Workflow.Application.Integrations;
using Workflow.Application.Queries.GetWorkflowVersionById;
using Workflow.Application.Workspace;
using Workflow.Domain.Entities;
using Workflow.Domain.Enums;
using Workflow.Domain.Repositories;

public sealed class WorkItemDtoAssembler : IWorkItemDtoAssembler
{
    private readonly IWorkflowRequestRepository _requests;
    private readonly IWorkflowAssignmentGroupRepository _groups;
    private readonly IWorkflowInstanceRepository _instances;
    private readonly IActivityInstanceRepository _activities;
    private readonly IWorkflowVersionRepository _versions;
    private readonly IWorkflowVariableRepository? _variables;
    private readonly IFormGateway? _forms;
    private readonly IStepMappingRuntime? _stepMappings;
    private readonly IWorkflowRoleAssignments? _roles;

    /// <summary>
    /// Form version schemas already read in this scope (one request), by form and pinned version, so every task of an
    /// activity read asks the Form Engine once per version. A missing schema is remembered as null (unavailable).
    /// </summary>
    private readonly Dictionary<(Guid FormId, int VersionNo), string?> _schemas = [];

    public WorkItemDtoAssembler(
        IWorkflowRequestRepository requests,
        IWorkflowAssignmentGroupRepository groups,
        IWorkflowInstanceRepository instances,
        IActivityInstanceRepository activities,
        IWorkflowVersionRepository versions, IWorkflowVariableRepository? variables = null, IFormGateway? forms = null, IWorkflowRoleAssignments? roles = null, IStepMappingRuntime? stepMappings = null)
    {
        _requests = requests;
        _groups = groups;
        _instances = instances;
        _activities = activities;
        _versions = versions;
        _variables = variables;
        _forms = forms;
        _roles = roles;
        _stepMappings = stepMappings;
    }

    public Task<WorkItemDto> ToDtoAsync(
        WorkItem item, bool includeOutcomes, CancellationToken cancellationToken = default) =>
        ToDtoAsync(item, includeOutcomes, includeFormPreviews: false, cancellationToken);

    public async Task<WorkItemDto> ToDtoAsync(
        WorkItem item, bool includeOutcomes, bool includeFormPreviews, CancellationToken cancellationToken = default)
    {
        var list = await ToDtoListAsync([item], cancellationToken);
        var dto = list[0];
        if (!includeOutcomes)
            return dto;

        var outcomes = await LoadOutcomesAsync(item, cancellationToken);
        var instance = await _instances.GetByIdAsync(item.WorkflowInstanceId, cancellationToken);
        var activity = await _activities.GetByIdAsync(item.ActivityInstanceId, cancellationToken);
        var version = instance is null ? null : await _versions.GetByIdWithProjectionAsync(instance.PinnedWorkflowVersionId, cancellationToken);
        var definition = version?.Activities.FirstOrDefault(a => a.NodeKey == activity?.ActivityNodeKey);
        try
        {
            var config = WorkflowTaskForm.Parse(definition?.ConfigurationJson);
            var binding = IntegrationJson.Read<BusinessActivityConfiguration>(definition?.ConfigurationJson ?? "{}");
            WorkflowSelectedFormDto? selectedForm = null;
            if (binding.FormDefinitionId is Guid formId && binding.FormVersionNo is > 0)
                selectedForm = new(formId, binding.FormVersionNo.Value, await SchemaAsync(formId, binding.FormVersionNo.Value, cancellationToken));
            var values = new Dictionary<string, object?>();
            if (item.FormDataJson is not null) values = JsonSerializer.Deserialize<Dictionary<string, object?>>(item.FormDataJson) ?? [];
            else if (_variables is not null && config.InputMappingJson is not null)
            {
                var variables = (await _variables.GetByInstanceIdAsync(item.WorkflowInstanceId, cancellationToken))
                    .ToDictionary(v => v.VariableName, v => JsonSerializer.Deserialize<JsonElement>(v.ValueJson ?? "null"));
                values = IntegrationValueMapper.Map(JsonSerializer.Serialize(new { variables }), WorkflowTaskForm.Mappings(config.InputMappingJson));
            }
            if (selectedForm is not null && item.FormDataJson is null && _forms is not null && item.ClaimedByUserId is Guid receiptActor)
            {
                var fill = await _forms.GetByClientIdAsync(selectedForm.FormId, item.FormReceiptKey(item.Id, receiptActor), "WorkItem", item.Id.ToString(), cancellationToken);
                if (fill is not null && (string.IsNullOrWhiteSpace(fill.SubmittedBy) || Guid.TryParse(fill.SubmittedBy, out var owner) && owner == receiptActor))
                    values = fill.Answers.ToDictionary(x => x.Key, x => x.Value);
            }
            ActivityFormProgress? progress = null;
            var history = new List<WorkflowFormVisitDto>();
            List<WorkflowFormPreviewDto>? previews = null;
            if (binding.FormSteps.Count > 0)
            {
                progress = ActivityFormProgress.Read(item.FormProgressJson, binding.FormSteps, item.Id);
                var step = binding.FormSteps.First(s => s.Id == progress.ActiveStepId);
                selectedForm = new(step.FormId, step.VersionNo, await SchemaAsync(step.FormId, step.VersionNo, cancellationToken), progress.VisitId, step.Id);
                values = item.Status == WorkItemStatus.Completed ? progress.Visits.LastOrDefault()?.Answers ?? [] : [];
                foreach (var visit in progress.Visits)
                    history.Add(new(visit.VisitId, visit.StepId, visit.FormId, visit.VersionNo, visit.SubmissionId,
                        visit.SubmittedAt, visit.RuleId, visit.Destination, visit.Answers, await SchemaAsync(visit.FormId, visit.VersionNo, cancellationToken)));
                // Operations reads only: every form step bound to this task's pinned node, as a blank schema only (no
                // answers, draft or submission), reusing the schemas already read for the active step and history.
                if (includeFormPreviews)
                {
                    previews = [];
                    foreach (var formStep in binding.FormSteps)
                        previews.Add(new(formStep.Id, formStep.FormId, formStep.VersionNo, await SchemaAsync(formStep.FormId, formStep.VersionNo, cancellationToken)));
                }
            }
            var snapshot = binding.TypedMapping is null ? null : await (_stepMappings ?? throw new InvalidOperationException("Step mapping runtime is required.")).ReadStepAsync(item, progress?.VisitId ?? item.Id, cancellationToken);
            if (item.Status != WorkItemStatus.Completed && snapshot?.Status == "Completed")
                foreach (var field in snapshot.Values) values.TryAdd(field.FieldKey, field.Value);
            return dto with
            {
                AvailableOutcomes = outcomes,
                MappingSnapshot = snapshot,
                FormFields = selectedForm is null ? config.FormFields : [],
                FormValues = values,
                FormVisitId = progress?.VisitId,
                FormDraftKey = item.FormDraftKey(progress?.VisitId ?? item.Id),
                FormReceiptKey = item.ClaimedByUserId is Guid claimant ? item.FormReceiptKey(progress?.VisitId ?? item.Id, claimant) : null,
                ActiveFormStepId = progress?.ActiveStepId,
                FormSteps = binding.FormSteps.Count > 0 ? binding.FormSteps : null,
                FormHistory = progress is null ? null : history,
                FormPreviews = previews,
                SelectedForm = selectedForm,
                InstructionsEn = config.InstructionsEn,
                InstructionsAr = config.InstructionsAr
            };
        }
        catch (Exception ex) when (ex is JsonException or InvalidOperationException)
        { return dto with { AvailableOutcomes = outcomes }; }
    }

    /// <summary>A pinned form version's schema, read once per scope; null when the version is unpinned or not found.</summary>
    private async Task<string?> SchemaAsync(Guid formId, int versionNo, CancellationToken cancellationToken)
    {
        if (_forms is null || versionNo <= 0) return null;
        if (!_schemas.TryGetValue((formId, versionNo), out var schema))
            _schemas[(formId, versionNo)] = schema = await _forms.GetVersionSchemaAsync(formId, versionNo, cancellationToken);
        return schema;
    }

    public async Task<IReadOnlyList<WorkItemDto>> ToDtoListAsync(
        IReadOnlyList<WorkItem> items, CancellationToken cancellationToken = default)
    {
        if (items.Count == 0)
            return [];

        var orgId = items[0].OrganizationId;
        var instanceIds = items.Select(i => i.WorkflowInstanceId).Distinct().ToList();
        var groupIds = items.Select(i => i.AssignmentGroupId).Distinct().ToList();

        var requests = await _requests.GetByInstanceIdsAsync(orgId, instanceIds, cancellationToken);
        var requestByInstance = requests.ToDictionary(r => r.WorkflowInstanceId);
        var names = await _groups.GetNamesByIdsAsync(orgId, groupIds, cancellationToken);

        var originalIds = requests
            .Where(r => r.OriginalAssignedGroupId is not null)
            .Select(r => r.OriginalAssignedGroupId!.Value)
            .Distinct()
            .ToList();
        var originalNames = originalIds.Count == 0
            ? new Dictionary<Guid, string>()
            : await _groups.GetNamesByIdsAsync(orgId, originalIds, cancellationToken);

        var roleNames = _roles is null ? new Dictionary<Guid, string>() : await _roles.NamesAsync(items.Where(w => w.AssignmentGroupId == Guid.Empty).Select(w => w.Id).ToArray(), cancellationToken);
        var now = DateTime.UtcNow;
        return items.Select(item =>
        {
            requestByInstance.TryGetValue(item.WorkflowInstanceId, out var request);
            names.TryGetValue(item.AssignmentGroupId, out var groupName);
            string? originalName = null;
            if (request?.OriginalAssignedGroupId is Guid og)
                originalNames.TryGetValue(og, out originalName);

            int? remaining = null;
            if (item.DueAt is DateTime due
                && item.Status is WorkItemStatus.Pending or WorkItemStatus.Claimed)
            {
                remaining = (int)Math.Round((due - now).TotalMinutes);
            }

            int? slaMinutes = request?.CurrentTaskSlaMinutes;
            if (slaMinutes is null && item.DueAt is DateTime dueAt)
                slaMinutes = Math.Max(0, (int)Math.Round((dueAt - item.CreatedAt).TotalMinutes));

            var baseDto = ClaimWorkItemCommandHandler.MapToDto(item);
            return baseDto with
            {
                AssignmentGroupName = item.AssignmentGroupId == Guid.Empty ? roleNames.GetValueOrDefault(item.Id) : groupName,
                RequestNumber = request?.RequestNumber,
                ServiceNameEn = request?.ServiceNameEn,
                ServiceNameAr = request?.ServiceNameAr,
                RequestDate = request?.RequestDate,
                CurrentStepNameEn = request?.CurrentActivityNameEn,
                CurrentStepNameAr = request?.CurrentActivityNameAr,
                SlaDurationMinutes = slaMinutes,
                RemainingSlaMinutes = remaining,
                OriginalGroupName = originalName,
            };
        }).ToList();
    }

    private async Task<IReadOnlyList<ActivityOutcomeDefinitionDto>?> LoadOutcomesAsync(
        WorkItem item, CancellationToken cancellationToken)
    {
        var instance = await _instances.GetByIdAsync(item.WorkflowInstanceId, cancellationToken);
        if (instance is null)
            return null;

        var activity = await _activities.GetByIdAsync(item.ActivityInstanceId, cancellationToken);
        var version = await _versions.GetByIdWithProjectionAsync(instance.PinnedWorkflowVersionId, cancellationToken);
        if (version is null)
            return null;

        var def = version.Activities.FirstOrDefault(a =>
            a.NodeKey == (activity?.ActivityNodeKey ?? instance.CurrentActivityNodeKey));
        if (def is null || def.Outcomes.Count == 0)
            return [];

        return def.Outcomes
            .Where(o => o.IsActive)
            .OrderBy(o => o.SortOrder)
            .Select(GetWorkflowVersionByIdQueryHandler.MapOutcome)
            .ToList();
    }
}
