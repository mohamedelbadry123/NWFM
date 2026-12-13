using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Xml.Linq;
using MediatR;
using Microsoft.EntityFrameworkCore;
using NWFM.Shared.Abstractions;
using NWFM.Shared.Integration.Organization;
using NWFM.Shared.Integration.Workflow;
using NWFM.Shared.Organization;
using NWFM.Shared.Results;
using Workflow.Application.Abstractions;
using Workflow.Application.Commands.ClaimWorkItem;
using Workflow.Application.Commands.CompleteWorkItem;
using Workflow.Application.Commands.CreateWorkflowDefinition;
using Workflow.Application.Commands.CreateWorkflowDraft;
using Workflow.Application.Commands.SaveWorkflowDraftXml;
using Workflow.Application.Integrations;
using Workflow.Application.Workspace;
using Workflow.Domain.Entities;
using Workflow.Domain.Enums;
using Workflow.Domain.Repositories;
using Workflow.Infrastructure.Persistence;

namespace Workflow.Infrastructure.Services;

internal sealed partial class WorkflowWorkspace(WorkflowDbContext db, ICurrentTenant tenant, ISender sender,
    IWorkflowRuntimeEngine engine, IWorkItemDtoAssembler assembler,
    IWorkflowVersionRepository versions, WorkflowActivityEvents events, IOrgScopeProvider scopes, IOrgDirectory directory,
    IWorkflowReferenceData? references = null, IWorkflowTaskTypeCatalog? taskTypes = null, IWorkflowRoleAssignments? roleAssignments = null,
    Microsoft.Extensions.Options.IOptions<Workflow.Application.Settings.WorkflowSettings>? routingSettings = null,
    NWFM.Shared.Integration.Forms.TrustedFormSubmissionActor? formSubmissionActor = null,
    NWFM.Shared.Integration.Workflow.IWorkflowRoleDirectory? roleDirectory = null,
    NWFM.Shared.Integration.Forms.IFormSchemaChecks? schemaChecks = null) : IWorkflowWorkspace
{
    private OrgScopeSet? _scope;

    /// <summary>The caller's coverage, read once per request so every check in it agrees.</summary>
    private async Task<OrgScopeSet> CallerScopeAsync(CancellationToken ct) => _scope ??= await scopes.GetCurrentUserScopeAsync(ct);

    private static Error Invalid(string message) => new("Workflow.Workspace.Invalid", message);

    public Task<Result<WorkspaceCreated>> CreateAsync(WorkspaceDefinitionInput input, Guid actor, CancellationToken ct) =>
        CreateDefinitionAsync(input, actor, false, ct);

    private Task<Result<WorkspaceCreated>> CreateDefinitionAsync(WorkspaceDefinitionInput input, Guid actor, bool ownedChild, CancellationToken ct) =>
        WorkflowExecutionLock.RunAsync(db, "workspace-create:" + tenant.OrganizationId, async () =>
        {
            if (actor == Guid.Empty || string.IsNullOrWhiteSpace(input.Name)) return Result.Failure<WorkspaceCreated>(Invalid("A name and signed-in workflow participant are required."));
            var settings = input.Settings;
            if (settings.DesignerVersion == 3 && routingSettings?.Value.RoutingV4Enabled == true) settings = settings with { DesignerVersion = 4 };
            if (settings.DesignerVersion == 4 && routingSettings?.Value.RoutingV4Enabled != true)
                return Result.Failure<WorkspaceCreated>(Invalid("Routing version 4 authoring is not enabled."));
            if (settings.IsHierarchical && settings.Kind == "Child" && !ownedChild)
                return Result.Failure<WorkspaceCreated>(Invalid("Create child workflows from a Task Type inside the main workflow."));
            if (settings.Kind is not (WorkflowWorkspaceDefinition.MainKind or WorkflowWorkspaceDefinition.ChildKind)) return Result.Failure<WorkspaceCreated>(Invalid("Select Main or Child workflow."));
            // Legacy children inherit location only; scoped children retain their eligible territory.
            if (settings.Kind == WorkflowWorkspaceDefinition.ChildKind && !settings.HasScopeSettings) settings = new(WorkflowWorkspaceDefinition.ChildKind, DesignerVersion: settings.DesignerVersion);
            else
            {
                var location = settings.Location;
                settings = settings with { ClusterCode = location.ClusterCode, CbuCode = location.CbuCode, BranchCode = location.BranchCode, OperationAreaCode = location.OperationAreaCode };
                var issues = await WorkflowWorkspacePublisher.ValidateLocationAsync(settings, directory, ct);
                if (issues.Count > 0) return Result.Failure<WorkspaceCreated>(Invalid(issues[0].Message));
            }
            if (!settings.HasScopeSettings)
                return Result.Failure<WorkspaceCreated>(Invalid("Select organization scope and the workflow's Activity Type or Task Type."));
            var classificationIssues = await WorkflowClassificationValidator.ValidateAsync(settings, references, taskTypes, ct);
            if (classificationIssues.Count > 0) return Result.Failure<WorkspaceCreated>(Invalid(classificationIssues[0].Message));
            var created = await sender.Send(new CreateWorkflowDefinitionCommand(tenant.OrganizationId, "workflow-" + Guid.NewGuid().ToString("N"), input.Name, input.NameAr, null, null), ct);
            if (created.IsFailure) return Result.Failure<WorkspaceCreated>(created.Error);
            var draft = await sender.Send(new CreateWorkflowDraftCommand(created.Value.Id, actor), ct);
            if (draft.IsFailure) return Result.Failure<WorkspaceCreated>(draft.Error);
            XNamespace ns = "https://privora.io/workflow/v1";
            var xml = new XElement(ns + "Workflow", new XAttribute("workspaceJson", JsonSerializer.Serialize(settings, IntegrationJson.Options)),
                new XElement(ns + "Activities", new XElement(ns + "Activity", new XAttribute("nodeKey", "start"), new XAttribute("type", "Start"), new XAttribute("name", "Start")),
                    new XElement(ns + "Activity", new XAttribute("nodeKey", "end"), new XAttribute("type", "End"), new XAttribute("name", "End"))), new XElement(ns + "Transitions"));
            var saved = await sender.Send(new SaveWorkflowDraftXmlCommand(draft.Value.Id, xml.ToString(), ExpectedRevision: draft.Value.Revision ?? ""), ct);
            return saved.IsSuccess ? Result.Success(new WorkspaceCreated(created.Value.Id, draft.Value.Id)) : Result.Failure<WorkspaceCreated>(saved.Error);
        }, ct);

    /// <summary>The main workflows the caller may start: published, and placed within their coverage.</summary>
    public async Task<IReadOnlyList<WorkspaceWorkflow>> CatalogAsync(CancellationToken ct)
    {
        var scope = await CallerScopeAsync(ct);
        var result = new List<WorkspaceWorkflow>();
        OrgHierarchy? hierarchy = null;
        foreach (var workflow in await CatalogForKindAsync(WorkflowWorkspaceDefinition.MainKind, ct))
        {
            var settings = WorkflowWorkspaceDefinition.Read(workflow.WorkspaceJson)!;
            if (!settings.HasScopeSettings)
            {
                if (Reaches(scope, workflow)) result.Add(workflow);
                continue;
            }
            var version = await versions.GetByIdWithProjectionAsync(workflow.VersionId, ct);
            if (version is null) continue;
            var eligible = await WorkflowScopeRules.StartScopesAsync(version, db, versions, ct);
            if (eligible.Count == 0) continue;
            hierarchy ??= await scopes.GetHierarchyAsync(ct);
            var coverage = OrgScopeSet.FromRows(eligible.Select(s => new OrgScopeRow(s.Level, s.Code, null)), hierarchy);
            if (scope.Overlaps(coverage)) result.Add(workflow with { StartScopes = eligible });
        }
        return result;
    }

    public Task<IReadOnlyList<WorkspaceWorkflow>> ChildrenAsync(CancellationToken ct, Guid? selectedVersionId = null) => CatalogForKindAsync(WorkflowWorkspaceDefinition.ChildKind, ct, selectedVersionId);

    /// <summary>A conflicting or unreadable location reaches only unrestricted callers — never everyone.</summary>
    private static bool Reaches(OrgScopeSet scope, WorkspaceWorkflow workflow)
    {
        if (scope.IsUnrestricted) return true;
        try { return WorkflowWorkspaceDefinition.Read(workflow.WorkspaceJson) is { HasLegacyConflict: false } settings && settings.Location.IsCoveredBy(scope); }
        catch (JsonException) { return false; }
    }
    private async Task<IReadOnlyList<WorkspaceWorkflow>> CatalogForKindAsync(string kind, CancellationToken ct, Guid? selectedVersionId = null)
    {
        var rows = await (from v in db.WorkflowVersions.AsNoTracking()
                          join d in db.WorkflowDefinitions on v.WorkflowDefinitionId equals d.Id
                          where d.IsActive && v.Status == WorkflowVersionStatus.Published && v.WorkspaceJson != null
                          select new WorkspaceWorkflow(d.Id, d.Name, d.NameAr, v.Id, v.VersionNumber, v.WorkspaceJson, d.DefinitionKey)).ToListAsync(ct);
        return rows.Where(x => WorkflowWorkspaceDefinition.KindOf(x.WorkspaceJson) == kind)
            .GroupBy(x => x.Id).SelectMany(g => g.Where(x => x.VersionId == selectedVersionId || x.VersionNumber == g.Max(v => v.VersionNumber)))
            .OrderBy(x => x.Name).ThenByDescending(x => x.VersionNumber).ToList();
    }

    public Task<Result<Guid>> StartAsync(Guid definitionId, WorkspaceStartInput input, Guid actor, bool administrator, CancellationToken ct) =>
        WorkflowExecutionLock.RunAsync(db, "workspace-start:" + tenant.OrganizationId, async () =>
        {
            if (input.RequestId == Guid.Empty || actor == Guid.Empty || input.IsDemo && !administrator) return Result.Failure<Guid>(Invalid("A request identifier and authorized participant are required."));
            var existing = await db.WorkflowInstances.FirstOrDefaultAsync(i => i.IdempotencyKey == "workspace:" + input.RequestId, ct);
            if (existing is not null)
            {
                var original = await db.WorkflowVersions.FindAsync([existing.PinnedWorkflowVersionId], ct);
                var originalSettings = WorkflowWorkspaceDefinition.Read(original?.WorkspaceJson);
                var requestedLocation = input.Location?.Normalized() ?? originalSettings?.DefaultLocation;
                return original?.WorkflowDefinitionId == definitionId && existing.StartedByUserId == actor && existing.IsDemo == input.IsDemo
                    && requestedLocation == existing.Location && existing.Location.IsCoveredBy(await CallerScopeAsync(ct))
                    ? Result.Success(existing.Id) : Result.Failure<Guid>(Invalid("This request identifier was already used for a different start."));
            }
            var workflow = (await CatalogForKindAsync(WorkflowWorkspaceDefinition.MainKind, ct)).FirstOrDefault(x => x.Id == definitionId);
            if (workflow is null) return Result.Failure<Guid>(Invalid("Select a published main workflow."));
            var settings = WorkflowWorkspaceDefinition.Read(workflow.WorkspaceJson)!;
            var issues = await WorkflowWorkspacePublisher.ValidateLocationAsync(settings, directory, ct);
            if (issues.Count > 0) return Result.Failure<Guid>(Invalid("This workflow's organization location is no longer valid. " + issues[0].Message));
            var location = input.Location?.Normalized() ?? settings.DefaultLocation;
            if (location is null) return Result.Failure<Guid>(Invalid("Select a location within this workflow's organization scope."));
            var placed = await CheckLocationAsync(workflow.VersionId, location, input.MainData?.DepartmentCode, ct);
            if (placed.IsFailure) return Result.Failure<Guid>(placed.Error);
            var mainDataError = MainDataError(input.Reference, input.MainData);
            if (mainDataError is not null) return Result.Failure<Guid>(Invalid(mainDataError));
            var parameters = await CheckParametersAsync(settings, input.Parameters, ct);
            if (parameters.IsFailure) return Result.Failure<Guid>(parameters.Error);
            var screen = "workspace:" + definitionId + (input.IsDemo ? ":demo" : "");
            var binding = await db.WorkflowBindings.FirstOrDefaultAsync(b => b.ScreenKey == screen, ct);
            if (binding is null)
            {
                binding = WorkflowBinding.Create(definitionId, tenant.OrganizationId, "Standalone", input.IsDemo ? "DemoWorkflowRequest" : "WorkflowRequest", "RequestSubmitted", DateTime.UtcNow,
                    "Managed workspace binding", WorkflowBindingMode.Active, screenKey: screen);
                if (input.IsDemo) binding.MarkDemo();
                binding.Activate(DateTime.UtcNow); db.WorkflowBindings.Add(binding); await db.SaveChangesAsync(ct);
            }
            var started = await engine.StartAsync(tenant.OrganizationId, binding.Id, input.RequestId.ToString(), "workspace:" + input.RequestId,
                DateTime.UtcNow, input.Reference, actor, pinnedWorkflowVersionId: workflow.VersionId, cancellationToken: ct, executionLocation: location);
            if (started.IsFailure) return Result.Failure<Guid>(started.Error);
            if (input.MainData is not null || parameters.Value.SchemaJson is not null)
            {
                var instance = await db.WorkflowInstances.FindAsync([started.Value.Id], ct);
                if (input.MainData is { } data)
                    instance!.SetMainData(input.Reference, data.Latitude, data.Longitude, data.Address, data.DepartmentCode, data.Priority, data.DueAt, data.Notes, DateTime.UtcNow);
                if (parameters.Value.SchemaJson is not null)
                    instance!.SetParameters(parameters.Value.SchemaJson, parameters.Value.ValuesJson, DateTime.UtcNow);
                await db.SaveChangesAsync(ct);
            }
            return Result.Success(started.Value.Id);
        }, ct);

    /// <summary>
    /// What the activity type asks for when one is started: its parameters schema and the answers to it. Answers are checked
    /// against the schema here, so a start from any client is held to the same rules; a type that asks for nothing takes none.
    /// </summary>
    private async Task<Result<(string? SchemaJson, string? ValuesJson)>> CheckParametersAsync(
        WorkflowWorkspaceDefinition settings, Dictionary<string, System.Text.Json.JsonElement>? answers, CancellationToken ct)
    {
        var schema = settings.FieldActivityTypeId is Guid typeId && references is not null
            ? await references.GetActivityTypeParametersSchemaAsync(typeId, ct) : null;
        return CheckParameters(schema, answers, schemaChecks);
    }

    /// <summary>Checks a start's parameter answers against the type's schema; a type with no schema takes none.</summary>
    internal static Result<(string? SchemaJson, string? ValuesJson)> CheckParameters(
        string? schema, Dictionary<string, System.Text.Json.JsonElement>? answers, NWFM.Shared.Integration.Forms.IFormSchemaChecks? checks)
    {
        if (string.IsNullOrWhiteSpace(schema))
            return answers is { Count: > 0 }
                ? Result.Failure<(string?, string?)>(Invalid("This activity type takes no parameters."))
                : Result.Success<(string? SchemaJson, string? ValuesJson)>((null, null));
        var values = (answers ?? []).ToDictionary(a => a.Key, a => (object?)a.Value, StringComparer.Ordinal);
        var issues = checks?.CheckAnswers(schema, values) ?? [];
        if (issues.Count > 0)
            return Result.Failure<(string?, string?)>(Invalid("Check the activity parameters: " + string.Join(" ", issues.Take(5).Select(i => $"{i.Field} {i.Message}"))));
        return Result.Success<(string? SchemaJson, string? ValuesJson)>((schema, System.Text.Json.JsonSerializer.Serialize(answers ?? [])));
    }

    public async Task<Result> CheckLocationAsync(Guid versionId, OrgLocation location, string? departmentCode, CancellationToken ct)
    {
        var version = await versions.GetByIdWithProjectionAsync(versionId, ct);
        var settings = WorkflowWorkspaceDefinition.Read(version?.WorkspaceJson);
        if (version is null || settings is null) return Result.Failure(Invalid("Select a published main workflow."));
        location = location.Normalized();
        if (!settings.AllowsLocation(location))
            return Result.Failure(Invalid("Select a location within this workflow's organization scope."));
        var department = string.IsNullOrWhiteSpace(departmentCode) ? null : departmentCode.Trim();
        if (!location.IsCoveredBy(await CallerScopeAsync(ct), department))
            return Result.Failure(Invalid("This location is outside your organization coverage."));
        if (!await directory.IsValidLocationAsync(location, ct))
            return Result.Failure(Invalid("Select an active location under its correct Cluster and CBU."));
        if (department is not null && !(await directory.GetUnitNamesAsync(OrgUnitLevels.Department, [department], ct)).ContainsKey(department))
            return Result.Failure(Invalid("Select a known department."));
        if (settings.HasScopeSettings && !await WorkflowScopeRules.AllowsTreeAsync(version, location, db, versions, ct))
            return Result.Failure(Invalid("This location is not supported by all of the workflow's child workflows."));
        return Result.Success();
    }

    /// <summary>The main-data rule as a message, checked before anything starts so a bad pin never leaves a half-made request.</summary>
    internal static string? MainDataError(string? reference, WorkspaceMainData? main)
    {
        try
        {
            WorkflowInstance.ValidateMainData(reference, main?.Latitude, main?.Longitude, main?.Address, main?.DepartmentCode, main?.Priority, main?.Notes);
            return null;
        }
        catch (NWFM.Shared.Exceptions.DomainException e) { return e.Message; }
    }

    public async Task<IReadOnlyList<WorkspaceInstanceSummary>> ListAsync(string? search, CancellationToken ct)
    {
        var visible = db.WorkflowInstances.AsNoTracking().Where(WorkflowScopeFilter.ForScope(await CallerScopeAsync(ct)));
        var query = from i in visible
                    join v in db.WorkflowVersions on i.PinnedWorkflowVersionId equals v.Id
                    join d in db.WorkflowDefinitions on v.WorkflowDefinitionId equals d.Id
                    where i.ParentInstanceId == null
                    select new { i.Id, d.Name, i.Status, i.CorrelationId, i.StartedAt, i.IsDemo, i.ClusterCode, i.CbuCode, i.BranchCode, i.OperationAreaCode };
        if (!string.IsNullOrWhiteSpace(search)) query = query.Where(i => i.Name.Contains(search) || i.CorrelationId != null && i.CorrelationId.Contains(search));
        return (await query.OrderByDescending(i => i.StartedAt).Take(200).ToListAsync(ct))
            .Select(i => new WorkspaceInstanceSummary(i.Id, i.Name, i.Status.ToString(), i.CorrelationId, i.StartedAt, i.IsDemo,
                new OrgLocation(i.ClusterCode, i.CbuCode, i.BranchCode, i.OperationAreaCode))).ToList();
    }

    private async Task<bool> ValidDemoActorAsync(WorkflowInstance root, Guid? demoActorId, bool administrator, CancellationToken ct) =>
        demoActorId is null || administrator && root.IsDemo && await db.Participants.AnyAsync(p => p.UserId == demoActorId && p.IsActive && p.IsDemo, ct);

    public async Task<Result<WorkspaceDetail>> GetAsync(Guid id, Guid actor, bool administrator, Guid? demoActorId, CancellationToken ct)
    {
        var root = await db.WorkflowInstances.FirstOrDefaultAsync(i => i.Id == id, ct);
        var scope = await CallerScopeAsync(ct);
        // Outside the caller's coverage reads as missing, so its existence is not disclosed either.
        if (root is null || !WorkflowScopeFilter.Allows(root, scope)) return Result.Failure<WorkspaceDetail>(Invalid("Instance not found."));
        if (!await ValidDemoActorAsync(root, demoActorId, administrator, ct)) return Result.Failure<WorkspaceDetail>(Invalid("Demo user selection is allowed only for demo instances and seeded demo users."));
        var effective = demoActorId ?? actor;
        var all = new List<WorkflowInstance> { root };
        var frontier = new List<Guid> { root.Id };
        for (var depth = 0; frontier.Count > 0 && depth < 16; depth++)
        {
            var children = await db.WorkflowInstances.Where(i => i.ParentInstanceId != null && frontier.Contains(i.ParentInstanceId.Value)).ToListAsync(ct);
            all.AddRange(children); frontier = children.Select(i => i.Id).ToList();
        }
        var tree = new List<WorkspaceExecution>();
        foreach (var instance in all)
        {
            var version = await versions.GetByIdWithProjectionAsync(instance.PinnedWorkflowVersionId, ct);
            var name = await db.WorkflowDefinitions.Where(d => d.Id == version!.WorkflowDefinitionId).Select(d => d.Name).FirstAsync(ct);
            var activityRows = await db.ActivityInstances.Where(a => a.WorkflowInstanceId == instance.Id).OrderBy(a => a.StartedAt).ToListAsync(ct);
            var activityDtos = new List<WorkspaceActivity>();
            var running = await WorkflowTreeGuard.CanRunAsync(db, instance.Id, ct);
            foreach (var activity in activityRows)
            {
                var definition = version!.Activities.First(a => a.NodeKey == activity.ActivityNodeKey);
                var config = IntegrationJson.Read<BusinessActivityConfiguration>(definition.ConfigurationJson);
                var items = await db.WorkItems.Where(w => w.ActivityInstanceId == activity.Id).ToListAsync(ct);
                var tasks = new List<WorkspaceTask>();
                foreach (var item in items)
                    tasks.Add(await DescribeTaskAsync(db, assembler, roleAssignments, instance, scope, config, running, item, effective, ct));
                activityDtos.Add(new(activity.Id, activity.ActivityNodeKey, activity.Name, activity.ActivityType.ToString(), activity.Status.ToString(), activity.Phase,
                    activity.StartedAt, activity.CompletedAt, activity.DueAt, config.DepartmentCode, config.FieldActivityCode, tasks,
                    config.AssignmentRoleIds is { Count: > 0 } assignedRoles ? $"{assignedRoles.Count} account roles" : null,
                    WorkspaceDesign.Configuration(definition.ConfigurationJson)["publishedSla"]?.Deserialize<PublishedSla>(IntegrationJson.Options), activity.BusinessStatus));
            }
            tree.Add(new(instance.Id, instance.ParentInstanceId, instance.ParentActivityInstanceId, name, instance.Status.ToString(), activityDtos, instance.BusinessStatus));
        }
        var ids = all.Select(i => i.Id).ToArray();
        var audit = await db.WorkflowEvents.AsNoTracking().Where(e => ids.Contains(e.WorkflowInstanceId)).OrderByDescending(e => e.OccurredAt).Take(1000).ToListAsync(ct);
        var actors = await db.Participants.AsNoTracking().ToDictionaryAsync(p => p.UserId, p => p.DisplayName, ct);
        var history = audit.OrderBy(e => e.OccurredAt).Select(e => new WorkspaceHistory(e.Id, e.WorkflowInstanceId, e.EventType.ToString(), e.ActivityNodeKey, e.ActorUserId,
            e.ActorUserId is Guid user ? actors.GetValueOrDefault(user) : null, e.OccurredAt, e.PayloadJson)).ToList();
        var jobs = await db.IntegrationJobs.AsNoTracking().Where(j => ids.Contains(j.WorkflowInstanceId)).OrderByDescending(j => j.CreatedAt).Take(200).ToListAsync(ct);
        var executions = tree.SelectMany(run => run.Activities).ToDictionary(activity => activity.Id);
        var operations = jobs.Select(j =>
        {
            executions.TryGetValue(j.ActivityInstanceId, out var execution);
            // Sequence events are required by their position in the graph. Their names belong to
            // the execution; EventName/EventNodeKey are only populated for lifecycle jobs.
            return new WorkspaceOperation(j.Id, j.WorkflowInstanceId, j.ActivityInstanceId, j.EventName ?? execution?.Name,
                j.Kind, j.EventTrigger, !j.IsActivityEvent || j.Required, j.Status, j.Attempts, j.Error, j.StatusCode,
                j.DeliveryResultJson, j.EventNodeKey ?? execution?.NodeKey);
        }).ToList();
        var demoActors = administrator && root.IsDemo ? await db.Participants.Where(p => p.IsActive && p.IsDemo).Select(p => new WorkspaceActor(p.UserId, p.DisplayName)).ToListAsync(ct) : [];
        return Result.Success(new WorkspaceDetail(root.Id, root.IsDemo, await LocationPartsAsync(root.Location, ct), tree, history, operations, demoActors));
    }

    /// <summary>
    /// One task as an actor sees it: its form and outcomes, whether they may act on it now and, if not, why. The actor must
    /// hold one of its roles, the run and its parents must be running, and coverage must reach the activity's
    /// department and activity type. The workspace detail and the field activity reads share this rule.
    /// </summary>
    internal static async Task<WorkspaceTask> DescribeTaskAsync(WorkflowDbContext db, IWorkItemDtoAssembler assembler,
        IWorkflowRoleAssignments? roleAssignments, WorkflowInstance instance, OrgScopeSet scope, BusinessActivityConfiguration config, bool running,
        WorkItem item, Guid effective, CancellationToken ct, bool formPreviews = false)
    {
        var activityId = item.ActivityInstanceId;
        var member = roleAssignments is not null && await roleAssignments.CanAccessAsync(item, effective, ct);
        var covered = WorkflowScopeFilter.Allows(instance, scope, config.DepartmentCode, config.FieldActivityCode);
        var canAct = running && member && covered && (item.Status == WorkItemStatus.Pending || item.Status == WorkItemStatus.Claimed && item.ClaimedByUserId == effective);
        var completionBlocked = await db.IntegrationJobs.AnyAsync(j => j.ActivityInstanceId == activityId && j.ExecutionKind != "Callable" && j.IsActivityEvent && j.Required && j.Status != "Completed", ct)
            || await db.MappingInvocations.AnyAsync(i => i.OriginActivityId == activityId && i.ExecutionKind == "RequiredEvent" && !i.Applied, ct);
        // Form previews are asked for by the Operations detail reads only; the workspace keeps its own read as it was.
        var dto = formPreviews ? await assembler.ToDtoAsync(item, true, includeFormPreviews: true, ct) : await assembler.ToDtoAsync(item, true, ct);
        return new(dto, canAct, canAct ? null : !running ? "Workflow or parent is paused or finished." : !member ? "Assigned to other roles."
            : !covered ? "This activity's department or activity type is outside your organization coverage." : "Task is completed or claimed by another user.", completionBlocked);
    }

    /// <summary>The instance's location level by level, named as a person reads it.</summary>
    private Task<IReadOnlyList<WorkspaceLocationPart>> LocationPartsAsync(OrgLocation location, CancellationToken ct) =>
        LocationPartsAsync(directory, location, ct);

    /// <inheritdoc cref="LocationPartsAsync(OrgLocation, CancellationToken)"/>
    internal static async Task<IReadOnlyList<WorkspaceLocationPart>> LocationPartsAsync(IOrgDirectory directory, OrgLocation location, CancellationToken ct)
    {
        var parts = new List<WorkspaceLocationPart>();
        var place = location.Normalized();
        foreach (var (level, code) in new[] { (OrgLevels.Cluster, place.ClusterCode), (OrgLevels.Cbu, place.CbuCode), (OrgLevels.Branch, place.BranchCode), (OrgLevels.OperationArea, place.OperationAreaCode) })
        {
            if (code is null) continue;
            var names = await directory.GetUnitNamesAsync(level, [code], ct);
            var name = names.GetValueOrDefault(code);
            parts.Add(new(level, code, name?.NameEn, name?.NameAr));
        }
        return parts;
    }

    public async Task<Result> ActAsync(Guid workItemId, WorkspaceActionInput input, Guid actor, bool administrator, CancellationToken ct)
    {
        var instanceId = await db.WorkItems.Where(w => w.Id == workItemId).Select(w => (Guid?)w.WorkflowInstanceId).FirstOrDefaultAsync(ct);
        if (instanceId is null) return Result.Failure(Invalid("Task not found."));
        return await WorkflowExecutionLock.RunAsync(db, "instance:" + instanceId, async () =>
        {
            var item = await db.WorkItems.FindAsync([workItemId], ct);
            var instance = await db.WorkflowInstances.FindAsync([instanceId.Value], ct);
            if (item is null || instance is null || input.RequestId == Guid.Empty || actor == Guid.Empty) return Result.Failure(Invalid("A task, signed-in actor and request identifier are required."));
            var scope = await CallerScopeAsync(ct);
            if (!WorkflowScopeFilter.Allows(instance, scope)) return Result.Failure(Invalid("Task not found."));
            if (!await ValidDemoActorAsync(instance, input.DemoActorId, administrator, ct)) return Result.Failure(Invalid("Demo actor selection is not permitted."));
            var effective = input.DemoActorId ?? actor;
            var fingerprint = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(new { workItemId, input, actor }))));
            var receipt = await db.WorkspaceActions.FirstOrDefaultAsync(r => r.RequestId == input.RequestId, ct);
            if (receipt is not null) return receipt.Fingerprint == fingerprint ? Result.Success() : Result.Failure(Invalid("This request identifier was already used for a different action."));
            if (!await WorkflowTreeGuard.CanRunAsync(db, instance.Id, ct)) return Result.Failure(Invalid("This workflow or its parent is not running."));
            var eligible = await Workflow.Application.Helpers.WorkItemEligibility.CheckAsync(item, effective, roleAssignments, roleDirectory, ct);
            if (eligible.IsFailure) return Result.Failure(Invalid(item.AssignedTeamId is null
                ? "The selected user is not eligible for this task's assigned roles."
                : "This task is held by a field team the selected user does not belong to."));
            if (item.Status is not (WorkItemStatus.Pending or WorkItemStatus.Claimed)) return Result.Failure(Invalid("This task is already finished."));
            var execution = await db.ActivityInstances.FindAsync([item.ActivityInstanceId], ct);
            var version = await versions.GetByIdWithProjectionAsync(instance.PinnedWorkflowVersionId, ct);
            var definition = version!.Activities.First(a => a.NodeKey == execution!.ActivityNodeKey);
            var activityConfig = IntegrationJson.Read<BusinessActivityConfiguration>(definition.ConfigurationJson);
            if (!WorkflowScopeFilter.Allows(instance, scope, activityConfig.DepartmentCode, activityConfig.FieldActivityCode))
                return Result.Failure(Invalid("This activity's department or activity type is outside your organization coverage."));
            if (definition.ActivityType == ActivityType.MainActivity && execution!.Phase != "AwaitingApproval") return Result.Failure(Invalid("Complete the child workflow before acting on its parent."));
            if (input.Comment?.Length > 4000) return Result.Failure(Invalid("Comments cannot exceed 4000 characters."));
            if ((input.Action.Equals("comment", StringComparison.OrdinalIgnoreCase) || input.Action.Equals("reject", StringComparison.OrdinalIgnoreCase)) && string.IsNullOrWhiteSpace(input.Comment)) return Result.Failure(Invalid("A comment is required."));
            if (input.Action == "comment")
            {
                db.WorkflowEvents.Add(WorkflowEvent.Append(instance.OrganizationId, instance.Id, WorkflowEventType.CommentAdded, DateTime.UtcNow, execution!.ActivityNodeKey, effective,
                    JsonSerializer.Serialize(new { comment = input.Comment, administratorId = input.DemoActorId is null ? (Guid?)null : actor, input.RequestId })));
                var queued = await events.QueueAsync(instance, definition, execution, "OnComment", input.RequestId.ToString("N"), ct,
                    new() { ["comment"] = input.Comment, ["ActorUserId"] = effective.ToString() });
                if (queued.IsFailure) return Result.Failure(queued.Error);
            }
            else
            {
                if (!definition.Outcomes.Any(o => o.IsActive && o.OutcomeKey == input.Action)) return Result.Failure(Invalid("Select a configured task outcome."));
                using var submissionActor = input.DemoActorId is null ? null
                    : (formSubmissionActor ?? throw new InvalidOperationException("Trusted form submission attribution is required for demo actions."))
                        .BeginAuthorizedDemo(item.Id, actor, effective, await db.Participants.Where(p => p.UserId == effective && p.IsActive && p.IsDemo).Select(p => p.DisplayName).SingleAsync(ct));
                if (item.Status == WorkItemStatus.Pending)
                { var claimed = await sender.Send(new ClaimWorkItemCommand(item.Id, effective, tenant.OrganizationId), ct); if (claimed.IsFailure) return Result.Failure(claimed.Error); }
                var completed = await sender.Send(new CompleteWorkItemCommand(item.Id, effective, tenant.OrganizationId, input.Action, input.Comment, FormValues: input.FormValues, FormVisitId: input.FormVisitId), ct);
                if (completed.IsFailure) return Result.Failure(completed.Error);
            }
            db.WorkspaceActions.Add(WorkflowWorkspaceAction.Create(tenant.OrganizationId, input.RequestId, workItemId, actor, effective, fingerprint));
            if (input.DemoActorId is not null) db.WorkflowEvents.Add(WorkflowEvent.Append(instance.OrganizationId, instance.Id, WorkflowEventType.DemoAction, DateTime.UtcNow,
                execution!.ActivityNodeKey, actor, JsonSerializer.Serialize(new { effectiveActorId = effective, action = input.Action, input.RequestId })));
            await db.SaveChangesAsync(ct);
            return Result.Success();
        }, ct);
    }
}
