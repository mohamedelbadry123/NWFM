using System.Text.Json;
using NWFM.Shared.Integration.Workflow;
using NWFM.Shared.Organization;
using NWFM.Shared.Results;
using Workflow.Application.DTOs;
using Workflow.Domain.Entities;

namespace Workflow.Application.Workspace;

public sealed record WorkspaceDefinitionInput(string Name, string? NameAr, WorkflowWorkspaceDefinition Settings);
public sealed record WorkspaceCreated(Guid DefinitionId, Guid VersionId);
public sealed record WorkspaceChildInput(Guid ParentVersionId, string NodeKey, string? ExpectedRevision = null);
public sealed record ChildOutline(Guid TaskTypeId, IReadOnlyList<ChildOutlineNode> Nodes);
public sealed record ChildOutlineNode(string Key, string Name, string? NameAr, string Type, IReadOnlyList<string> Next, IReadOnlyList<string> Events);
public sealed record WorkspaceStartInput(Guid RequestId, string? Reference, bool IsDemo = false, OrgLocation? Location = null, WorkspaceMainData? MainData = null,
    Dictionary<string, JsonElement>? Parameters = null);
/// <summary>A request's main data beyond its reference and location: what it is about, how urgent, where exactly.</summary>
public sealed record WorkspaceMainData(string? DepartmentCode = null, string? Priority = null, DateTime? DueAt = null, string? Notes = null,
    decimal? Latitude = null, decimal? Longitude = null, string? Address = null);
public sealed record WorkspaceActionInput(Guid RequestId, string Action, string? Comment = null, Dictionary<string, JsonElement>? FormValues = null, Guid? DemoActorId = null, Guid? FormVisitId = null);
public sealed record WorkspaceWorkflow(Guid Id, string Name, string? NameAr, Guid VersionId, int VersionNumber, string? WorkspaceJson, string? DefinitionKey = null)
{
    public IReadOnlyList<WorkflowOrganizationScope>? StartScopes { get; init; }
}
public sealed record WorkspaceInstanceSummary(Guid Id, string Name, string Status, string? Reference, DateTime StartedAt, bool IsDemo, OrgLocation Location);
/// <summary>One named level of an instance's organization location, for display. Level is one of <see cref="OrgLevels"/>.</summary>
public sealed record WorkspaceLocationPart(string Level, string Code, string? NameEn, string? NameAr);
public sealed record WorkspaceTask(WorkItemDto Task, bool CanAct, string? DisabledReason, bool CompletionBlocked = false);
public sealed record WorkspaceActivity(Guid Id, string NodeKey, string Name, string Type, string Status, string? Phase,
    DateTime StartedAt, DateTime? CompletedAt, DateTime? DueAt, string? DepartmentCode, string? FieldActivityCode, IReadOnlyList<WorkspaceTask> Tasks, string? AssignedTo = null, PublishedSla? Sla = null, WorkflowLookupItem? BusinessStatus = null)
{
    public TaskTypeMoreInfoDto? MoreInfo { get; init; }
    public bool? IsCurrentTaskType { get; init; }
    public IReadOnlyList<WorkspaceCurrentStep>? CurrentSteps { get; init; }
}
public sealed record WorkspaceCurrentStep(Guid InstanceId, Guid StepExecutionId, string NodeKey, string Name, string Status,
    WorkflowLookupItem? BusinessStatus, IReadOnlyList<Guid> WorkItemIds);
public sealed record WorkspaceExecution(Guid Id, Guid? ParentInstanceId, Guid? ParentActivityInstanceId, string Name, string Status, IReadOnlyList<WorkspaceActivity> Activities, WorkflowLookupItem? BusinessStatus = null);
public sealed record WorkspaceHistory(Guid Id, Guid InstanceId, string Type, string? NodeKey, Guid? ActorId, string? ActorName, DateTime OccurredAt, string? PayloadJson);
public sealed record WorkspaceOperation(Guid Id, Guid InstanceId, Guid ActivityId, string? Name, string Kind, string? Trigger, bool Required, string Status, int Attempts, string? Error, int? StatusCode, string? ResponseJson, string? EventNodeKey = null);
public sealed record WorkspaceActor(Guid UserId, string Name);
public sealed record WorkspaceDetail(Guid Id, bool IsDemo, IReadOnlyList<WorkspaceLocationPart> Location, IReadOnlyList<WorkspaceExecution> Tree,
    IReadOnlyList<WorkspaceHistory> History, IReadOnlyList<WorkspaceOperation> Operations, IReadOnlyList<WorkspaceActor> DemoActors)
{
    public WorkspaceDetail WithTaskTypeDetails(IReadOnlyList<TaskTypeMoreInfoDto> panels)
    {
        var panelsByVisit = panels.ToDictionary(panel => panel.TaskTypeExecutionId);
        // The workspace returns executions parent-first. Carry the nearest active Task Type
        // through calls, and start a new group when a nested Main Activity takes ownership.
        var ownersByActiveExecution = new Dictionary<Guid, Guid?>();
        var steps = new List<(Guid Visit, WorkspaceCurrentStep Step)>();
        foreach (var run in Tree)
        {
            if (run.Status is not ("Running" or "Suspended")) continue;
            Guid? owner = null;
            if (run.Id != Id && (run.ParentActivityInstanceId is not Guid parent ||
                !ownersByActiveExecution.TryGetValue(parent, out owner))) continue;
            foreach (var activity in run.Activities.Where(a => a.Status == "Active"))
            {
                ownersByActiveExecution[activity.Id] = activity.Type == "MainActivity" ? activity.Id : owner;
                if (owner is Guid visit && activity.Type == "UserTask")
                    steps.Add((visit, new(run.Id, activity.Id, activity.NodeKey, activity.Name, activity.Status,
                        activity.BusinessStatus, activity.Tasks.Select(entry => entry.Task.Id).ToArray())));
            }
        }
        var stepsByVisit = steps.ToLookup(row => row.Visit, row => row.Step);
        var tree = Tree.Select(run => run with
        {
            Activities = run.Activities.Select(activity => activity.Type != "MainActivity" ? activity : activity with
            {
                MoreInfo = panelsByVisit.GetValueOrDefault(activity.Id),
                IsCurrentTaskType = ownersByActiveExecution.ContainsKey(activity.Id),
                CurrentSteps = stepsByVisit[activity.Id].ToArray()
            }).ToArray()
        }).ToArray();
        return this with { Tree = tree };
    }
}

public interface IWorkflowWorkspace
{
    Task<WorkspaceLibraryPage> LibraryAsync(WorkspaceLibraryQuery query, CancellationToken ct);
    Task<Result<WorkspaceCreated>> CreateAsync(WorkspaceDefinitionInput input, Guid actor, CancellationToken ct);
    Task<Result<WorkspaceWorkflow>> OpenChildAsync(WorkspaceChildInput input, Guid actor, CancellationToken ct);
    Task<Result<IReadOnlyDictionary<string, ChildOutline>>> ChildOutlinesAsync(Guid parentVersionId, CancellationToken ct);
    Task<IReadOnlyList<WorkspaceWorkflow>> CatalogAsync(CancellationToken ct);
    Task<IReadOnlyList<WorkspaceWorkflow>> ChildrenAsync(CancellationToken ct, Guid? selectedVersionId = null);
    Task<Result<Guid>> StartAsync(Guid definitionId, WorkspaceStartInput input, Guid actor, bool administrator, CancellationToken ct);
    Task<IReadOnlyList<WorkspaceInstanceSummary>> ListAsync(string? search, CancellationToken ct);
    Task<Result<WorkspaceDetail>> GetAsync(Guid id, Guid actor, bool administrator, Guid? demoActorId, CancellationToken ct);
    Task<Result> ActAsync(Guid workItemId, WorkspaceActionInput input, Guid actor, bool administrator, CancellationToken ct);

    /// <summary>
    /// Whether a request of this published version may sit at <paramref name="location"/> under
    /// <paramref name="departmentCode"/>: the start rules — the workflow's scope, the caller's coverage,
    /// an active, correctly parented location, a known department and every child workflow's scope.
    /// </summary>
    Task<Result> CheckLocationAsync(Guid versionId, OrgLocation location, string? departmentCode, CancellationToken ct) =>
        Task.FromResult(Result.Success());
}
