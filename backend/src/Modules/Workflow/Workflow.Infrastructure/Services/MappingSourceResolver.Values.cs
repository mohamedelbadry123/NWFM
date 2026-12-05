using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using NWFM.Shared.Integration.Workflow;
using Workflow.Application.Integrations;
using Workflow.Application.Mapping;
using Workflow.Application.Workspace;
using Workflow.Domain.Entities;
using Workflow.Domain.Enums;

namespace Workflow.Infrastructure.Services;

internal sealed partial class MappingSourceResolver
{
    private async Task<JsonElement?> ReadWorkflowInputAsync(WorkflowInstance instance, string key, bool allowLegacy, CancellationToken ct)
    {
        var scope = await db.RoutingScopes.IgnoreQueryFilters().AsNoTracking()
            .Where(s => s.Id == instance.Id && s.OrganizationId == instance.OrganizationId).Select(s => s.ValuesJson).SingleOrDefaultAsync(ct);
        if (scope is not null)
        {
            var values = JsonSerializer.Deserialize<Dictionary<string, JsonElement>>(scope)!;
            return values.TryGetValue("$input." + key, out var value) ? value : null;
        }
        if (!allowLegacy) return null;
        var captured = await db.MoreInfoInputs.AsNoTracking().Where(s => s.WorkflowInstanceId == instance.Id && s.OrganizationId == instance.OrganizationId)
            .Select(s => s.ValuesJson).SingleOrDefaultAsync(ct);
        if (captured is not null)
        {
            var values = JsonSerializer.Deserialize<Dictionary<string, JsonElement>>(captured)!;
            return values.TryGetValue(key, out var value) ? value : null;
        }
        // Earlier hierarchical versions kept mutable variables only. An overwritten row cannot establish the input value.
        var original = await db.WorkflowVariables.IgnoreQueryFilters().AsNoTracking()
            .Where(v => v.WorkflowInstanceId == instance.Id && v.OrganizationId == instance.OrganizationId && v.VariableName == key
                && v.CreatedAt <= instance.StartedAt && v.UpdatedAt <= instance.StartedAt)
            .Select(v => v.ValueJson).SingleOrDefaultAsync(ct);
        return original is null ? null : JsonSerializer.Deserialize<JsonElement>(original);
    }

    private async Task<ResolvedMappingSource> ReadSourceValueAsync(SourceReference source, WorkflowInstance? instance,
        Guid organizationId, Guid actor, Guid originId, WorkflowActorAccess access, bool isRelated, CancellationToken ct,
        ResolvedMappingSource? priorSource = null, WorkflowMappingInvocation? lineage = null, WorkflowMappingInvocation? invocation = null,
        IReadOnlyList<ResolvedMappingSource>? priorSources = null, DateTime? asOf = null)
    {
        Guid? activityPin = priorSource?.ActivityInstanceId;
        Guid? formVisitPin = priorSource?.FormVisitId;
        Guid? invocationPin = priorSource?.InvocationId;
        ResolvedMappingSource Missing() => new("Missing", default, instance?.Id, null, null, invocationPin, null, source, activityPin, formVisitPin);
        if (instance is null) return Missing();
        if (instance.OrganizationId != organizationId || instance.PinnedWorkflowVersionId != source.WorkflowVersionId
            || !await db.WorkflowVersions.IgnoreQueryFilters().AnyAsync(v => v.Id == source.WorkflowVersionId && v.WorkflowDefinitionId == source.WorkflowDefinitionId, ct))
            throw new UnauthorizedAccessException("Source identity does not match its runtime pin.");
        await AuthorizeSourceAsync(instance, source, actor, ct);
        ResolvedMappingSource Value(JsonElement value, Guid? submission = null, Guid? result = null, Guid? call = null, DateTime? completed = null)
            => new("Available", value.Clone(), instance.Id, submission, result, call,
                completed is DateTime at ? new DateTimeOffset(DateTime.SpecifyKind(at, DateTimeKind.Utc)) : null, source, activityPin, formVisitPin);
        async Task<ResolvedMappingSource> Produced(JsonElement value, WorkflowMappingInvocation producer)
        {
            var receipts = JsonSerializer.Deserialize<List<ResolvedMappingSource>>(producer.SourcesJson, IntegrationJson.Options)!;
            var output = receipts.SingleOrDefault(s => s.Source.Kind == "EventOutput" && s.Source.NodeKey == producer.TargetNodeKey
                && s.Source.WorkflowVersionId == producer.TargetVersionId && s.Source.FieldKey == source.FieldKey);
            var dependencies = output?.Dependencies ?? receipts.Where(s => s.InvocationId != producer.Id).Select(s => s with { Value = default }).ToList();
            await AuthorizeProvenanceAsync(dependencies, organizationId, actor, ct);
            return Value(value, call: producer.Id, completed: producer.CompletedAt) with { Dependencies = dependencies };
        }
        if (source.Kind == "WorkflowInput")
        {
            var value = await ReadWorkflowInputAsync(instance, source.FieldKey, invocation is null, ct);
            return value.HasValue ? Value(value.Value, completed: instance.StartedAt) : Missing();
        }
        if (source.Kind == "InvocationInput" && invocation is not null)
        {
            var dependencies = (priorSources ?? []).Where(s => s.Source.Kind != "InvocationInput").Select(s => s with { Value = default }).ToList();
            await AuthorizeProvenanceAsync(dependencies, organizationId, actor, ct);
            return invocation.InvocationInputsJson is null ? Missing() : Value(JsonSerializer.Deserialize<JsonElement>(invocation.InvocationInputsJson), call: invocation.Id,
                completed: invocation.WindowAnchor) with
            { Dependencies = dependencies };
        }
        // Explicit invocation ancestry wins over graph results; never read the latest independent call.
        if (lineage is not null)
        {
            if (!lineage.Applied) return Missing();
            var outputs = JsonSerializer.Deserialize<Dictionary<string, JsonElement>>(lineage.OutputsJson ?? "{}")!;
            return outputs.TryGetValue(source.FieldKey, out var value) ? await Produced(value, lineage) : Missing();
        }
        var origin = await db.ActivityInstances.IgnoreQueryFilters().AsNoTracking().SingleAsync(a => a.Id == originId, ct);
        if (!isRelated && instance.Id != origin.WorkflowInstanceId)
        {
            var sourceOriginInstance = await db.WorkflowInstances.IgnoreQueryFilters().AsNoTracking().SingleAsync(i => i.Id == origin.WorkflowInstanceId, ct);
            for (var depth = 0; sourceOriginInstance.ParentInstanceId is Guid parent && depth < 17; depth++)
            {
                if (sourceOriginInstance.ParentActivityInstanceId is Guid parentActivity)
                {
                    var anchorActivity = await db.ActivityInstances.IgnoreQueryFilters().AsNoTracking().SingleAsync(a => a.Id == parentActivity, ct);
                    if (parent == instance.Id) { origin = anchorActivity; break; }
                }
                sourceOriginInstance = await db.WorkflowInstances.IgnoreQueryFilters().AsNoTracking().SingleAsync(i => i.Id == parent, ct);
            }
        }
        var sourceCutoff = !isRelated && instance.Id != origin.WorkflowInstanceId ? await CommonAncestorCutoffAsync(instance, origin, ct) : origin.StartedAt;
        if (source.Kind == "EventOutput")
        {
            var events = await db.MappingInvocations.IgnoreQueryFilters().AsNoTracking().Where(i => i.TargetInstanceId == instance.Id && i.TargetNodeKey == source.NodeKey
                && (i.ExecutionKind == "RequiredEvent" || i.ExecutionKind == "OptionalEvent") && (invocationPin == null || i.Id == invocationPin)
                && (asOf == null || i.CreatedAt <= asOf))
                .OrderByDescending(i => i.CreatedAt).ThenBy(i => i.Id).Take(1001).ToListAsync(ct);
            if (events.Count > 1000) throw new FormatException("Event source visit limit exceeded.");
            var eligible = new List<WorkflowMappingInvocation>();
            foreach (var candidate in events)
            {
                var parentActivity = await db.ActivityInstances.IgnoreQueryFilters().AsNoTracking().SingleAsync(a => a.Id == candidate.OriginActivityId, ct);
                if (activityPin is Guid fixedActivity && parentActivity.Id != fixedActivity) continue;
                if (!isRelated && instance.Id != origin.WorkflowInstanceId && parentActivity.StartedAt > sourceCutoff) continue;
                if (isRelated || instance.Id != origin.WorkflowInstanceId || await VisibleAsync(parentActivity, origin, ct)) eligible.Add(candidate);
            }
            if (eligible.Select(i => i.OriginTokenId).Distinct().Count() > 1 && (isRelated || instance.Id != origin.WorkflowInstanceId))
                throw new FormatException("Event source has ambiguous branch lineage.");
            var captured = eligible.FirstOrDefault();
            if (captured is not null)
            {
                activityPin = captured.OriginActivityId; invocationPin = captured.Id;
                if (!captured.Applied || asOf is DateTime ended && !(captured.CompletedAt <= ended)) return Missing();
                var outputs = JsonSerializer.Deserialize<Dictionary<string, JsonElement>>(captured.OutputsJson ?? "{}")!;
                return outputs.TryGetValue(source.FieldKey, out var value) ? await Produced(value, captured) : Missing();
            }
        }
        var visits = await db.ActivityInstances.IgnoreQueryFilters().AsNoTracking().Where(a => a.WorkflowInstanceId == instance.Id && a.ActivityNodeKey == source.NodeKey
                && (asOf == null || a.StartedAt <= asOf))
            .OrderByDescending(a => a.StartedAt).ThenBy(a => a.Id).Take(1001).ToListAsync(ct);
        if (visits.Count > 1000) throw new FormatException("Source visit limit exceeded.");
        var visible = new List<ActivityInstance>();
        foreach (var visit in visits)
            if (isRelated || instance.Id != origin.WorkflowInstanceId && visit.StartedAt <= sourceCutoff
                || instance.Id == origin.WorkflowInstanceId && await VisibleAsync(visit, origin, ct)) visible.Add(visit);
        // A related or different instance cannot borrow an arbitrary fork's latest result.
        if (visible.Select(a => a.ExecutionTokenId).Distinct().Count() > 1 && (isRelated || instance.Id != origin.WorkflowInstanceId))
            throw new FormatException("Source has ambiguous branch lineage.");
        var execution = activityPin is Guid pinnedActivity ? visible.SingleOrDefault(a => a.Id == pinnedActivity) : visible.FirstOrDefault();
        if (execution is null) return Missing();
        activityPin = execution.Id;
        if (source.Kind == "StepMetadata")
        {
            if (execution.ActivityType != ActivityType.UserTask) throw new FormatException("Step metadata requires a user step.");
            return source.FieldKey switch
            {
                "Status" when asOf is null || execution.CompletedAt <= asOf || execution.FailedAt <= asOf => Value(JsonSerializer.SerializeToElement(execution.Status.ToString())),
                "Status" => throw new FormatException("The historical step status was not captured."),
                "Name" => Value(JsonSerializer.SerializeToElement(execution.Name)),
                "StartedAt" => Value(JsonSerializer.SerializeToElement(execution.StartedAt)),
                "CompletedAt" when execution.CompletedAt is DateTime completed && (asOf is null || completed <= asOf) => Value(JsonSerializer.SerializeToElement(completed)),
                "CompletedAt" => Missing(),
                _ => throw new FormatException("Unknown step metadata field.")
            };
        }
        if (source.Kind == "FormField")
        {
            if (source.FormId is not Guid formId || source.FormVersion is not int formVersion) throw new FormatException("Form source requires exact pins.");
            var node = await db.ActivityDefinitions.IgnoreQueryFilters().AsNoTracking().SingleAsync(n => n.WorkflowVersionId == source.WorkflowVersionId && n.NodeKey == source.NodeKey, ct);
            var config = IntegrationJson.Read<BusinessActivityConfiguration>(node.ConfigurationJson);
            var pinned = source.FormStepId is null ? config.FormDefinitionId == formId && config.FormVersionNo == formVersion
                : config.FormSteps.Any(s => s.Id == source.FormStepId && s.FormId == formId && s.VersionNo == formVersion);
            var info = await forms.FindFieldActivityFormAsync(formId, ct);
            if (!pinned || info is null || config.TaskTypeId is not Guid type || taskTypes is null || !(await taskTypes.FormIdsAsync(type, ct)).Contains(formId)
                || !DesignerMappingCatalog.Allowed(WorkflowWorkspaceDefinition.Read((await db.WorkflowVersions.IgnoreQueryFilters().SingleAsync(v => v.Id == source.WorkflowVersionId, ct)).WorkspaceJson), access.Scope, access.Hierarchy, info.DepartmentCode, info.FieldActivityCode))
                throw new UnauthorizedAccessException("The pinned form source is unavailable or forbidden.");
            var item = await db.WorkItems.IgnoreQueryFilters().AsNoTracking().SingleOrDefaultAsync(w => w.ActivityInstanceId == execution.Id, ct);
            if (item is null) return Missing();
            var progress = item.FormProgressJson is null ? null : JsonSerializer.Deserialize<ActivityFormProgress>(item.FormProgressJson);
            if (asOf is null && formVisitPin is null && progress is not null && progress.ActiveStepId == source.FormStepId && progress.ExitNodeKey is null) formVisitPin = progress.VisitId;
            var visit = progress?.Visits.LastOrDefault(v => v.StepId == source.FormStepId && v.FormId == formId && v.VersionNo == formVersion
                && (formVisitPin is null || v.VisitId == formVisitPin) && (asOf is null || v.SubmittedAt <= asOf));
            if (source.FormStepId is not null && visit is null) return Missing();
            formVisitPin = visit?.VisitId;
            if (visit is null && item.Status != WorkItemStatus.Completed) return Missing();
            var recorded = visit is null
                ? await forms.GetByClientIdAsync(formId, item.CompletedFormReceiptKey ?? item.Id, "WorkItem", item.Id.ToString(), ct)
                : await forms.GetByClientIdAsync(formId, visit.ReceiptKey ?? visit.VisitId, "WorkItem", item.Id + ":" + visit.VisitId, ct);
            if (recorded is null || recorded.VersionNo != formVersion || visit is not null && recorded.SubmissionId != visit.SubmissionId
                || asOf is DateTime cutoff && !(recorded.SubmittedDate?.UtcDateTime <= cutoff)) return Missing();
            var completedBy = visit?.ActorId ?? item.CompletedByUserId;
            if (completedBy is Guid owner && owner != Guid.Empty && !string.IsNullOrWhiteSpace(recorded.SubmittedBy)
                && (!Guid.TryParse(recorded.SubmittedBy, out var submittedBy) || submittedBy != owner))
                throw new UnauthorizedAccessException("The form receipt was not submitted by the completion actor.");
            if (!recorded.Answers.TryGetValue(source.FieldKey, out var answer)) return Missing();
            var fieldInfo = (await forms.GetFieldsAsync(formId, formVersion, ct)).SingleOrDefault(f => f.DataName == source.FieldKey);
            var schema = fieldInfo is null ? null : DesignerMappingCatalog.FieldSchema(fieldInfo.FieldType);
            if (schema is null) throw new FormatException("Pinned form field has no supported type.");
            var value = JsonSerializer.SerializeToElement(answer);
            // FormGateway deliberately exposes SQL JSON columns as text. Decode only schema-declared structures.
            if (schema.Type is "array" or "object" && value.ValueKind == JsonValueKind.String)
                value = JsonSerializer.Deserialize<JsonElement>(value.GetString()!);
            MappingTypes.ValidateValue(schema, value);
            return Value(value, recorded.SubmissionId, completed: recorded.SubmittedDate?.UtcDateTime);
        }
        var typed = await db.MappingInvocations.IgnoreQueryFilters().AsNoTracking().SingleOrDefaultAsync(i => (i.ExecutionKind == "Graph" || i.ExecutionKind == "OptionalGraph") && i.OriginActivityId == execution.Id && i.Applied
            && (asOf == null || i.CompletedAt <= asOf), ct);
        if (typed is not null)
        {
            var values = JsonSerializer.Deserialize<Dictionary<string, JsonElement>>(typed.OutputsJson ?? "{}")!;
            return values.TryGetValue(source.FieldKey, out var value) ? await Produced(value, typed) : Missing();
        }
        if (source.Kind == "EventOutput")
        {
            var legacy = await db.IntegrationJobs.IgnoreQueryFilters().AsNoTracking().SingleOrDefaultAsync(j => j.ActivityInstanceId == execution.Id
                && j.InvocationId == null && j.Status == "Completed" && (!j.IsActivityEvent || j.EventTrigger == "InFlow" && j.EventNodeKey == source.NodeKey)
                && (asOf == null || j.UpdatedAt <= asOf), ct);
            if (legacy is not null)
            {
                var values = JsonSerializer.Deserialize<Dictionary<string, JsonElement>>(legacy.ResultJson ?? "{}")!;
                return values.TryGetValue(source.FieldKey, out var value) ? Value(value, result: legacy.Id, completed: legacy.UpdatedAt) : Missing();
            }
        }
        var result = await db.RoutingResults.IgnoreQueryFilters().AsNoTracking().SingleOrDefaultAsync(r => r.ActivityInstanceId == execution.Id
            && (asOf == null || r.CreatedAt <= asOf), ct);
        if (result is null) return Missing();
        var fields = JsonSerializer.Deserialize<Dictionary<string, JsonElement>>(result.ValuesJson)!;
        return fields.TryGetValue(source.FieldKey, out var field) ? Value(field, result: result.Id, completed: result.CreatedAt) : Missing();
    }
}
