using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using NWFM.Shared.Integration.Forms;
using NWFM.Shared.Integration.Organization;
using NWFM.Shared.Integration.Workflow;
using NWFM.Shared.Results;
using Workflow.Application.DTOs;
using Workflow.Application.Integrations;
using Workflow.Application.Mapping;
using Workflow.Application.Workspace;
using Workflow.Domain.Entities;
using Workflow.Domain.Enums;
using Workflow.Domain.Repositories;
using Workflow.Infrastructure.Persistence;

namespace Workflow.Infrastructure.Services;

internal sealed partial class WorkflowWorkspacePublisher(WorkflowDbContext db, IWorkflowReferenceData references,
    IWorkflowVersionRepository versions, IOrgDirectory directory, IWorkflowTaskTypeCatalog? taskTypes = null, IFormGateway? forms = null,
    IWorkflowRoleDirectory? roleDirectory = null, Workflow.Application.Routing.IWorkflowRouting? routing = null, MappingPublicationValidator? mappingValidator = null,
    IDesignerMappingCatalog? sourceCatalog = null) : IWorkflowWorkspacePublisher
{
    public async Task<IReadOnlyList<WorkflowValidationIssueDto>> ValidateAsync(WorkflowVersion version, CancellationToken ct)
    {
        var errors = new List<WorkflowValidationIssueDto>();
        if (version.Activities.Any(a => (a.ConfigurationJson ?? "").Contains("typedMapping", StringComparison.Ordinal)))
            errors.AddRange(await (mappingValidator ?? throw new InvalidOperationException("Mapping publication validator is required.")).ValidateAsync(version, ct));
        if (Workflow.Application.Routing.RoutingDefinition.Enabled(version.WorkspaceJson))
        {
            if (routing is null) errors.Add(new("ROUTING_UNAVAILABLE", "Routing validation is unavailable."));
            else errors.AddRange((await routing.ValidateAsync(version, ct)).Select(e => new WorkflowValidationIssueDto(e.Code, e.Message, e.NodeKey, e.Field, ConnectionKey: e.ConnectionKey)));
        }
        IReadOnlyList<WorkflowLookupItem>? availableRoles = null;
        foreach (var node in version.Activities.Where(a => a.ActivityType is ActivityType.UserTask or ActivityType.MainActivity))
        {
            try
            {
                var assignments = IntegrationJson.Read<BusinessActivityConfiguration>(node.ConfigurationJson).AssignmentRoleIds;
                if (assignments is null) { errors.Add(new("ASSIGNMENT_ROLES_INVALID", "Select existing account roles.", node.NodeKey)); continue; }
                if (assignments.Count == 0) continue;
                availableRoles ??= roleDirectory is null ? [] : await roleDirectory.ListAsync(ct);
                if (assignments.Count > 50 || assignments.Distinct().Count() != assignments.Count || assignments.Any(id => id == Guid.Empty || !availableRoles.Any(r => r.Id == id)))
                    errors.Add(new("ASSIGNMENT_ROLES_INVALID", "One or more selected account roles are unavailable. Review Assignment before publishing.", node.NodeKey));
                if (node.AssignmentRules.Any(r => r.IsActive)) errors.Add(new("ASSIGNMENT_ROLES_MIXED", "Role and legacy group assignments cannot be combined.", node.NodeKey));
            }
            catch (JsonException) { errors.Add(new("ASSIGNMENT_ROLES_INVALID", "Assignment role settings are invalid.", node.NodeKey)); }
        }
        WorkflowWorkspaceDefinition? hierarchy;
        try { hierarchy = WorkflowWorkspaceDefinition.Read(version.WorkspaceJson); }
        catch (JsonException) { return [new("WORKSPACE_INVALID", "Workflow settings are invalid.")]; }
        PublishedBusinessStatuses? compiledStatuses = null;
        var childProposals = new HashSet<string>();
        if (version.IsDraft)
        {
            var check = await BusinessStatusPublication.CompileAsync(version, hierarchy, references, ct);
            compiledStatuses = check.Snapshot;
            errors.AddRange(check.Errors);
        }
        if (hierarchy?.IsHierarchical == true) ValidateHierarchy(version, hierarchy, errors);
        if (hierarchy?.MoreInfo is not null && await MoreInfoPublication.ValidateAsync(version, hierarchy, sourceCatalog, ct) is { } moreInfoError)
            errors.Add(new("MORE_INFO_INVALID", moreInfoError));
        if (hierarchy?.TaskTypeMoreInfo is not null)
        {
            try
            {
                var layouts = MoreInfoLayout.ReadTaskTypes(hierarchy);
                if (!hierarchy.IsHierarchical || hierarchy.Kind != WorkflowWorkspaceDefinition.MainKind ||
                    layouts.Any(pair => pair.Value is null || !version.Activities.Any(node =>
                        node.NodeKey == pair.Key && node.ActivityType == ActivityType.MainActivity)))
                    errors.Add(new("MORE_INFO_INVALID", "Configure each More Info layout on a Task Type in this main workflow."));
            }
            catch (JsonException) { errors.Add(new("MORE_INFO_INVALID", "The Task Type More Info configuration is invalid.")); }
        }
        if (version.IsDraft)
            foreach (var activity in version.Activities.Where(a => a.ActivityType is ActivityType.UserTask or ActivityType.MainActivity))
            {
                BusinessActivityConfiguration config;
                try { config = IntegrationJson.Read<BusinessActivityConfiguration>(activity.ConfigurationJson); }
                catch (JsonException) { errors.Add(new("ACTIVITY_CONFIG", "Activity settings are invalid.", activity.NodeKey)); continue; }
                void Error(string code, string message) => errors.Add(new(code, message, activity.NodeKey));

                if (config.TaskTypeId is not Guid typeId || taskTypes is null || !await taskTypes.IsActiveAsync(typeId, ct))
                    Error("ACTIVITY_TASK_TYPE", "Select an active Task Type for this activity.");
                else if (hierarchy?.IsHierarchical == true && activity.ActivityType == ActivityType.MainActivity)
                    continue;
                else if (config.FormSteps.Count > 0)
                    await ValidateFormStepsAsync(version, activity, config, typeId, errors, ct);
                else if (config.FormDefinitionId is not Guid formId || config.FormVersionNo is not > 0)
                    Error("ACTIVITY_FORM_REQUIRED", "Select one published form in the Form tab.");
                else if (!(await taskTypes.FormIdsAsync(typeId, ct)).Contains(formId))
                    Error("ACTIVITY_FORM_MEMBERSHIP", "The selected form no longer belongs to this Task Type. Select a form in the Form tab.");
                else if (forms is null || await forms.FindPublishedAsync(formId, ct) is not { AcceptsSubmissions: true }
                    || await forms.GetVersionSchemaAsync(formId, config.FormVersionNo.Value, ct) is null)
                    Error("ACTIVITY_FORM_UNAVAILABLE", "The selected form version is unavailable. Select a usable published form.");
            }
        if (version.IsDraft) ValidateFormRouteTermination(version, errors);
        if (string.IsNullOrWhiteSpace(version.WorkspaceJson))
        {
            if (version.Activities.Any(a => a.ActivityType == ActivityType.MainActivity))
                errors.Add(new("WORKSPACE_REQUIRED", "Select the workflow kind and organization location before publishing main activities."));
            return errors;
        }
        WorkflowWorkspaceDefinition? workspace;
        try { workspace = WorkflowWorkspaceDefinition.Read(version.WorkspaceJson); }
        catch (JsonException) { errors.Add(new("WORKSPACE_INVALID", "Workflow settings are invalid.")); return errors; }
        if (workspace is null || workspace.Kind is not ("Main" or "Child"))
        { errors.Add(new("WORKSPACE_KIND", "Select Main or Child workflow.")); return errors; }
        var simplified = WorkspaceDesign.IsSimplified(version.WorkspaceJson);
        if (simplified)
        {
            try { await ValidateSimplifiedAsync(version, errors, ct); }
            catch (Exception ex) when (ex is JsonException or InvalidOperationException or FormatException)
            { errors.Add(new("ACTIVITY_CONFIG", "Activity settings contain an invalid value.")); }
        }
        errors.AddRange(await ValidateLocationAsync(workspace, directory, ct));
        errors.AddRange(await WorkflowClassificationValidator.ValidateAsync(workspace, references, taskTypes, ct));
        if (workspace.HasScopeSettings && workspace.HasRequiredLocation)
        {
            try
            {
                if ((await WorkflowScopeRules.StartScopesAsync(version, db, versions, ct)).Count == 0)
                    errors.Add(new("WORKSPACE_CHILD_SCOPE", "The workflow and its child workflows must share an eligible organization location."));
            }
            catch (JsonException)
            {
                errors.Add(new("WORKSPACE_CHILD_SCOPE", "A child workflow has invalid settings or configuration."));
            }
        }
        if (workspace.Kind == "Main" && !version.Activities.Any(a => a.ActivityType == ActivityType.MainActivity))
            errors.Add(new("WORKSPACE_MAIN_ACTIVITY", "Add at least one main activity with a child workflow."));

        foreach (var activity in version.Activities)
        {
            BusinessActivityConfiguration config;
            try { config = IntegrationJson.Read<BusinessActivityConfiguration>(activity.ConfigurationJson); }
            catch (JsonException) { errors.Add(new("ACTIVITY_CONFIG", "Activity settings are invalid.", activity.NodeKey)); continue; }
            void Error(string code, string message) => errors.Add(new(code, message, activity.NodeKey));
            if (activity.ActivityType is ActivityType.UserTask or ActivityType.MainActivity)
            {
                if (!await references.IsValidFieldActivityAsync(config.DepartmentCode ?? "", config.FieldActivityCode ?? "", ct))
                    Error("ACTIVITY_FIELD_TYPE", "The activity needs an active SLA classification. Select a form with a Department and Field Activity Type.");
                foreach (var rule in activity.AssignmentRules.Where(r => r.IsActive))
                    if (rule.ReferenceId is Guid group && !await db.AssignmentGroups.AnyAsync(g => g.Id == group && g.IsActive, ct))
                        Error("ACTIVITY_GROUP", "Select an active assigned group in this tenant.");
                if (!simplified && config.SlaDurationHours is null or <= 0 && config.SlaPolicyId is null)
                    Error("ACTIVITY_SLA", "Set a positive SLA duration or choose an SLA policy.");
                if (!simplified && config.SlaPolicyId is Guid policyId && !await db.SlaPolicies.AnyAsync(p => p.Id == policyId && p.IsActive, ct))
                    Error("ACTIVITY_SLA", "Select an active SLA policy available to this tenant.");
                if (!Workflow.Application.Routing.RoutingDefinition.Enabled(version.WorkspaceJson) && !(workspace.IsHierarchical && activity.ActivityType == ActivityType.MainActivity) && activity.Outcomes.Any(o => o.OutcomeKey.Equals("reject", StringComparison.OrdinalIgnoreCase)))
                {
                    if (string.IsNullOrWhiteSpace(config.RejectTargetNodeKey) || !version.Activities.Any(a => a.NodeKey == config.RejectTargetNodeKey && a.ActivityType is ActivityType.UserTask or ActivityType.MainActivity))
                        Error("ACTIVITY_REWORK", "Select a business activity as the rejection/rework destination.");
                    if (activity.Outcomes.Any(o => o.OutcomeKey.Equals("reject", StringComparison.OrdinalIgnoreCase) && !o.RequiresComment))
                        Error("REJECTION_COMMENT", "Reject must require a comment.");
                }
            }
            if (activity.ActivityType == ActivityType.MainActivity)
            {
                var exactMatchRequired = version.IsDraft && workspace.Kind == WorkflowWorkspaceDefinition.MainKind;
                if (exactMatchRequired && (config.TaskTypeId is not Guid taskTypeId || taskTypes is null
                    || !await taskTypes.IsActiveAsync(taskTypeId, ct)))
                    Error("MAIN_TASK_TYPE", "Select an active Task Type for this activity.");
                if (!workspace.IsHierarchical && !activity.Outcomes.Any(o => o.OutcomeKey.Equals("approve", StringComparison.OrdinalIgnoreCase)))
                    Error("MAIN_APPROVAL", "Main activities require an Approve outcome.");
                var child = await ResolveChildAsync(config, ct);
                if (child is null) Error("MAIN_CHILD", workspace.IsHierarchical ? "Open this Task Type’s child workflow and publish it before publishing the main workflow." : "Select a published child workflow.");
                else
                {
                    if (version.IsDraft)
                    {
                        var statusCheck = await BusinessStatusPublication.CompileAsync(child, WorkflowChildMatch.ReadChild(child.WorkspaceJson), references, ct);
                        if (child.PublishedBusinessStatusesJson != null && BusinessStatusPublication.ProposesActivity(statusCheck.Snapshot))
                            childProposals.Add(activity.NodeKey);
                        foreach (var issue in statusCheck.Errors) Error(issue.Code, issue.Message);
                    }
                    if (exactMatchRequired && !WorkflowChildMatch.Matches(workspace, WorkflowChildMatch.ReadChild(child.WorkspaceJson), config.TaskTypeId))
                        Error("MAIN_CHILD_MATCH", "The child workflow must have the same Task Type as this activity and exactly the same organization scope as the main workflow.");
                    if (workspace.IsHierarchical && WorkflowWorkspaceDefinition.Read(child.WorkspaceJson) is { } childSettings
                        && (childSettings.ParentDefinitionId != version.WorkflowDefinitionId || childSettings.ParentNodeKey != activity.NodeKey))
                        Error("MAIN_CHILD_OWNER", "Create this child workflow from its owning Task Type.");
                    if (WorkflowWorkspaceDefinition.KindOf(child.WorkspaceJson) != WorkflowWorkspaceDefinition.ChildKind) Error("MAIN_CHILD_KIND", "Main activities require a workflow published as Child.");
                    if (WorkflowWorkspaceDefinition.Read(child.WorkspaceJson) is { MoreInfo: not null } childLayout &&
                        await MoreInfoPublication.ValidateAsync(child, childLayout, sourceCatalog, ct, new(version.WorkflowDefinitionId, version.Id)) is { } childInfoError)
                        Error("MORE_INFO_INVALID", childInfoError);
                    if (workspace.TaskTypeMoreInfo is { ValueKind: JsonValueKind.Object } layouts &&
                        layouts.TryGetProperty(activity.NodeKey, out var layoutJson))
                    {
                        try
                        {
                            var layout = layoutJson.Deserialize<MoreInfoLayout>(IntegrationJson.Options);
                            if (layout is null || WorkflowWorkspaceDefinition.Read(child.WorkspaceJson) is not { } taskChild)
                                Error("MORE_INFO_INVALID", "Select a child workflow for this Task Type's More Info.");
                            else if (await MoreInfoPublication.ValidateLayoutAsync(child, taskChild, layout, sourceCatalog, ct,
                                new(version.WorkflowDefinitionId, version.Id), owningVersion: version) is { } taskInfoError)
                                Error("MORE_INFO_INVALID", taskInfoError);
                        }
                        catch (JsonException) { Error("MORE_INFO_INVALID", "The Task Type More Info configuration is invalid."); }
                    }
                    if (!await CheckTreeAsync(child, new HashSet<Guid> { version.WorkflowDefinitionId }, 1, ct, new(version.WorkflowDefinitionId, version.Id)))
                        Error("CHILD_RECURSION", "Child workflow references must be acyclic and at most 16 levels deep.");
                }
            }
            if (activity.ActivityType == ActivityType.CallActivity && version.IsDraft && workspace.Kind == WorkflowWorkspaceDefinition.MainKind)
            {
                var child = await ResolveChildAsync(config, ct);
                if (child is null || !WorkflowChildMatch.SameScope(workspace, WorkflowChildMatch.ReadChild(child.WorkspaceJson)))
                    Error("CALL_CHILD_SCOPE", "The called workflow must have exactly the same organization scope as the main workflow.");
            }
            var ids = new HashSet<string>(StringComparer.Ordinal);
            foreach (var item in config.Events ?? [])
            {
                if (item is null) { Error("EVENT_CONFIG", "Configure each activity event."); continue; }
                if (string.IsNullOrWhiteSpace(item.Id) || item.Id.Length > 64 || !ids.Add(item.Id)) Error("EVENT_ID", "Every event needs a unique identifier of at most 64 characters within its activity.");
                if (item.Trigger is not ("OnEnter" or "OnApprove" or "OnReject" or "OnComment" or "OnComplete" or "OnFailure" or "OnSlaBreach")) Error("EVENT_TRIGGER", "Select a supported event trigger.");
                if (item.Kind is not ("Http" or "Soap" or "Sms" or "Email")) { Error("EVENT_KIND", "Select REST, SOAP, SMS or Email."); continue; }
                if (item.Configuration.ValueKind != JsonValueKind.Object) { Error("EVENT_CONFIG", "Configure the event request."); continue; }
                if (item.Configuration.TryGetProperty("typedMapping", out _) || item.Configuration.TryGetProperty("mappingMode", out var eventMode)
                    && (eventMode.ValueKind != JsonValueKind.String || eventMode.GetString() != "Legacy"))
                    Error("EVENT_TYPED_NODE_REQUIRED", "Typed mappings require a designer Event node with stable source pins. Inline legacy activity events retain their existing mapping mode.");
                foreach (var message in IntegrationConfigurationRules.Validate(item.Kind == "Email" ? "Email" : "Http", item.DeliveryConfiguration())) Error("EVENT_CONFIG", message);
                if (!item.Configuration.TryGetProperty("connectionId", out var id) || id.ValueKind != JsonValueKind.String || !Guid.TryParse(id.GetString(), out var connectionId)
                    || !await db.IntegrationConnections.AnyAsync(c => c.Id == connectionId && c.Kind == (item.Kind == "Email" ? "Smtp" : "Http"), ct))
                    Error("EVENT_CONNECTION", "Select a compatible connection in this tenant.");
            }
        }
        if (version.IsDraft && errors.Count == 0)
            BusinessStatusPublication.ValidateParallelRegions(version, compiledStatuses, childProposals, errors);
        return errors;
    }

    public async Task<Result> PreparePublicationAsync(WorkflowVersion version, CancellationToken ct)
    {
        var errors = await ValidateAsync(version, ct);
        if (errors.Count > 0) return Result.Failure(new Error(errors[0].Code, errors[0].Message));
        if (version.WorkspaceJson is null) return Result.Success();
        if (WorkspaceDesign.IsSimplified(version.WorkspaceJson))
            foreach (var activity in version.Activities.Where(a => a.ActivityType is ActivityType.UserTask or ActivityType.MainActivity))
            {
                var config = WorkspaceDesign.Configuration(activity.ConfigurationJson);
                var department = config["departmentCode"]!.GetValue<string>();
                var field = config["fieldActivityCode"]!.GetValue<string>();
                var organizationId = await db.WorkflowDefinitions.Where(d => d.Id == version.WorkflowDefinitionId).Select(d => d.OrganizationId).SingleAsync(ct);
                var policy = await db.SlaPolicies.SingleAsync(p => p.OrganizationId == organizationId && p.IsActive && p.DepartmentCode == department && p.FieldActivityCode == field, ct);
                config["publishedSla"] = System.Text.Json.Nodes.JsonNode.Parse(JsonSerializer.Serialize(await WorkspaceSla.SnapshotAsync(db, policy, ct), IntegrationJson.Options));
                config.Remove("slaPolicyId"); config.Remove("slaDurationHours"); config.Remove("slaEscalationKey");
                activity.SetPublishedConfiguration(config.ToJsonString());
            }
        var pins = new Dictionary<string, Guid>();
        var childProposals = new HashSet<string>();
        foreach (var activity in version.Activities.Where(a => a.ActivityType is ActivityType.MainActivity or ActivityType.CallActivity))
        {
            var child = await ResolveChildAsync(IntegrationJson.Read<BusinessActivityConfiguration>(activity.ConfigurationJson), ct);
            if (child is null) continue;
            var childStatuses = await BusinessStatusPublication.CompileAsync(child, WorkflowChildMatch.ReadChild(child.WorkspaceJson), references, ct);
            if (childStatuses.Errors.FirstOrDefault() is { } issue) return Result.Failure(new Error(issue.Code, issue.Message));
            if (child.PublishedBusinessStatusesJson != null && BusinessStatusPublication.ProposesActivity(childStatuses.Snapshot))
                childProposals.Add(activity.NodeKey);
            pins[activity.NodeKey] = child.Id;
        }
        var settings = WorkflowWorkspaceDefinition.Read(version.WorkspaceJson)!;
        var status = await BusinessStatusPublication.CompileAsync(version, settings, references, ct);
        BusinessStatusPublication.ValidateParallelRegions(version, status.Snapshot, childProposals, status.Errors);
        if (status.Errors.FirstOrDefault() is { } invalid) return Result.Failure(new Error(invalid.Code, invalid.Message));
        version.PinBusinessStatuses(status.Snapshot == null ? null : JsonSerializer.Serialize(status.Snapshot, IntegrationJson.Options));
        version.PinChildVersions(JsonSerializer.Serialize(pins));
        if (settings.Kind == WorkflowWorkspaceDefinition.MainKind)
        {
            var definition = await db.WorkflowDefinitions.SingleAsync(d => d.Id == version.WorkflowDefinitionId, ct);
            var screen = "workspace:" + definition.Id;
            if (!await db.WorkflowBindings.AnyAsync(b => b.ScreenKey == screen, ct))
            {
                var binding = WorkflowBinding.Create(definition.Id, definition.OrganizationId, "Standalone", "WorkflowRequest", "RequestSubmitted",
                    DateTime.UtcNow, "Managed workflow workspace binding", WorkflowBindingMode.Active, screenKey: screen);
                binding.Activate(DateTime.UtcNow); db.WorkflowBindings.Add(binding);
            }
        }
        return Result.Success();
    }

    /// <summary>
    /// The location rules shared by creating, publishing and starting a workflow. A main workflow is
    /// placed at least at cluster and CBU, every unit active and under its parent (branch and operation
    /// area as siblings under the CBU); a child names no place — it takes its parent's when it starts.
    /// </summary>
    internal static async Task<IReadOnlyList<WorkflowValidationIssueDto>> ValidateLocationAsync(
        WorkflowWorkspaceDefinition workspace, IOrgDirectory directory, CancellationToken ct)
    {
        if (workspace.HasLegacyConflict)
            return [new("WORKSPACE_LOCATION_CONFLICT", "This workflow's saved location names two different CBUs or branches. Re-select its organization location.")];
        if (workspace.HasScopeSettings)
        {
            if (workspace.SchemaVersion != 2 || !workspace.HasRequiredLocation || !workspace.Location.IsEmpty)
                return [new("WORKSPACE_SCOPE_REQUIRED", "Select at least one cluster and valid organization scopes (up to 500).")];
            if (WorkflowScopeRows.Validate(workspace) is { } rowProblem)
                return [new(WorkflowScopeRows.InvalidCode, rowProblem)];
            foreach (var scope in workspace.OrganizationScopes!)
                if (!await directory.IsValidLocationAsync(scope.Location, ct))
                    return [new("WORKSPACE_SCOPE", "Select active organization units under their correct Cluster and CBU.")];
            return [];
        }
        var location = workspace.Location;
        if (workspace.Kind == WorkflowWorkspaceDefinition.ChildKind)
            return location.IsEmpty ? [] : [new("WORKSPACE_INHERITANCE", "Child workflows inherit the main workflow's organization location; remove the local selection.")];
        if (!workspace.HasRequiredLocation)
            return [new("WORKSPACE_LOCATION_REQUIRED", "Select at least a cluster and a CBU for a main workflow.")];
        if (!await directory.IsValidLocationAsync(location, ct))
            return [new("WORKSPACE_LOCATION", "Select an active cluster and CBU; a branch or operation area must belong to that CBU.")];
        return [];
    }

    private async Task<WorkflowVersion?> ResolveChildAsync(BusinessActivityConfiguration config, CancellationToken ct)
    {
        var definition = await db.WorkflowDefinitions.FirstOrDefaultAsync(d => d.DefinitionKey == config.DefinitionKey && d.IsActive, ct);
        if (definition is null) return null;
        var version = config.VersionId is Guid id ? await versions.GetByIdWithProjectionAsync(id, ct)
            : await versions.GetLatestPublishedWithProjectionAsync(definition.Id, ct);
        return version?.WorkflowDefinitionId == definition.Id && version.Status == WorkflowVersionStatus.Published ? version : null;
    }

    private async Task<bool> CheckTreeAsync(WorkflowVersion version, HashSet<Guid> ancestors, int depth, CancellationToken ct, Workflow.Application.Mapping.MappingTreePin root)
    {
        if (depth >= 16 || !ancestors.Add(version.WorkflowDefinitionId)) return false;
        if (version.Activities.Any(a => (a.ConfigurationJson ?? "").Contains("typedMapping", StringComparison.Ordinal))
            && (mappingValidator is null || (await mappingValidator.ValidateAsync(version, ct, root)).Count > 0)) return false;
        var pins = JsonSerializer.Deserialize<Dictionary<string, Guid>>(version.PinnedChildVersionsJson ?? "{}")!;
        foreach (var activity in version.Activities.Where(a => a.ActivityType is ActivityType.MainActivity or ActivityType.CallActivity))
        {
            var config = IntegrationJson.Read<BusinessActivityConfiguration>(activity.ConfigurationJson);
            if (pins.TryGetValue(activity.NodeKey, out var pinned)) config.VersionId = pinned;
            var child = await ResolveChildAsync(config, ct);
            if (child is null || !await CheckTreeAsync(child, new HashSet<Guid>(ancestors), depth + 1, ct, root)) return false;
        }
        return true;
    }
}
