using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using NWFM.Shared.Results;
using Workflow.Application.Integrations;
using Workflow.Application.Workspace;
using Workflow.Domain.Entities;
using Workflow.Domain.Enums;

namespace Workflow.Infrastructure.Services;

internal sealed partial class WorkflowWorkspace
{
    public Task<Result<WorkspaceWorkflow>> OpenChildAsync(WorkspaceChildInput input, Guid actor, CancellationToken ct) =>
        WorkflowExecutionLock.RunAsync(db, "workspace-create:" + tenant.OrganizationId, async () =>
        {
            var parent = await versions.GetByIdWithProjectionAsync(input.ParentVersionId, ct);
            if (actor == Guid.Empty || parent is null || !await db.WorkflowDefinitions.AnyAsync(
                d => d.Id == parent.WorkflowDefinitionId && d.OrganizationId == tenant.OrganizationId && (!parent.IsDraft || d.IsActive), ct))
                return Result.Failure<WorkspaceWorkflow>(Invalid("Workflow not found."));
            if (parent.IsDraft && input.ExpectedRevision is not null &&
                input.ExpectedRevision != Workflow.Application.Routing.RoutingDraftRevision.Of(parent))
                return Result.Failure<WorkspaceWorkflow>(new("Workflow.Draft.Conflict", "The parent draft has changed. Reload before opening this Task Type."));
            var settings = WorkflowWorkspaceDefinition.Read(parent.WorkspaceJson);
            var node = parent.Activities.FirstOrDefault(a => a.NodeKey == input.NodeKey && a.ActivityType == ActivityType.MainActivity);
            if (settings is not { IsHierarchical: true, Kind: "Main" } || node is null)
                return Result.Failure<WorkspaceWorkflow>(Invalid("Select a Task Type in a main workflow."));
            var config = IntegrationJson.Read<BusinessActivityConfiguration>(node.ConfigurationJson);
            if (config.TaskTypeId is not Guid typeId || parent.IsDraft && (taskTypes is null || !await taskTypes.IsActiveAsync(typeId, ct)))
                return Result.Failure<WorkspaceWorkflow>(Invalid("Select an active Task Type before creating its child workflow."));

            var candidates = await OwnedCandidatesAsync(parent.WorkflowDefinitionId, settings, config.VersionId is Guid pin ? [pin] : [], ct);
            var existing = ResolveOwned(candidates[(node.NodeKey, typeId)], parent.IsDraft, config.VersionId);
            if (existing is not null) return Result.Success(existing);
            if (!parent.IsDraft) return Result.Failure<WorkspaceWorkflow>(Invalid("The pinned child workflow is unavailable."));

            var childSettings = new WorkflowWorkspaceDefinition("Child", DesignerVersion: settings.DesignerVersion)
            {
                SchemaVersion = 2,
                OrganizationScopes = settings.OrganizationScopes,
                ScopeRows = settings.ScopeRows,
                TaskTypeId = typeId,
                ParentDefinitionId = parent.WorkflowDefinitionId,
                ParentNodeKey = node.NodeKey,
            };
            var created = await CreateDefinitionAsync(new(node.Name + " — steps", node.NameAr, childSettings), actor, true, ct);
            if (created.IsFailure) return Result.Failure<WorkspaceWorkflow>(created.Error);
            var definition = await db.WorkflowDefinitions.SingleAsync(d => d.Id == created.Value.DefinitionId, ct);
            return Result.Success(new WorkspaceWorkflow(definition.Id, definition.Name, definition.NameAr,
                created.Value.VersionId, 1, JsonSerializer.Serialize(childSettings, IntegrationJson.Options), definition.DefinitionKey));
        }, ct);

    private async Task<ILookup<(string NodeKey, Guid TypeId), WorkspaceWorkflow>> OwnedCandidatesAsync(
        Guid definitionId, WorkflowWorkspaceDefinition parent, Guid[] pins, CancellationToken ct)
    {
        var ownerId = definitionId.ToString();
        var rows = await (from v in db.WorkflowVersions.AsNoTracking()
                          join d in db.WorkflowDefinitions on v.WorkflowDefinitionId equals d.Id
                          where d.OrganizationId == tenant.OrganizationId && (d.IsActive || pins.Contains(v.Id))
                              && v.WorkspaceJson != null && v.WorkspaceJson.ToLower().Contains(ownerId)
                              && (v.Status == WorkflowVersionStatus.Draft || v.Status == WorkflowVersionStatus.Published || pins.Contains(v.Id))
                          select new WorkspaceWorkflow(d.Id, d.Name, d.NameAr, v.Id, v.VersionNumber, v.WorkspaceJson, d.DefinitionKey)).ToListAsync(ct);
        var owned = new List<(string NodeKey, Guid TypeId, WorkspaceWorkflow Child)>();
        foreach (var row in rows)
        {
            try
            {
                if (WorkflowWorkspaceDefinition.Read(row.WorkspaceJson) is { IsHierarchical: true, Kind: "Child", ParentNodeKey: string key, TaskTypeId: Guid type } child
                    && child.ParentDefinitionId == definitionId && WorkflowChildMatch.SameScope(parent, child))
                    owned.Add((key, type, row));
            }
            catch (JsonException) { /* Invalid settings cannot establish ownership. */ }
        }
        return owned.ToLookup(o => (o.NodeKey, o.TypeId), o => o.Child);
    }

    private static WorkspaceWorkflow? ResolveOwned(IEnumerable<WorkspaceWorkflow> owned, bool draft, Guid? pin) =>
        draft ? owned.OrderByDescending(c => c.VersionNumber).FirstOrDefault() : owned.FirstOrDefault(c => c.VersionId == pin);

    public async Task<Result<IReadOnlyDictionary<string, ChildOutline>>> ChildOutlinesAsync(Guid parentVersionId, CancellationToken ct)
    {
        var parent = await versions.GetByIdWithProjectionAsync(parentVersionId, ct);
        if (parent is null || !await db.WorkflowDefinitions.AnyAsync(d => d.Id == parent.WorkflowDefinitionId && d.OrganizationId == tenant.OrganizationId, ct)
            || WorkflowWorkspaceDefinition.Read(parent.WorkspaceJson) is not { Kind: "Main", IsHierarchical: true } settings)
            return Result.Failure<IReadOnlyDictionary<string, ChildOutline>>(Invalid("Main workflow not found."));

        var owners = parent.Activities.Where(a => a.ActivityType == ActivityType.MainActivity)
            .Select(a => (a.NodeKey, Config: IntegrationJson.Read<BusinessActivityConfiguration>(a.ConfigurationJson)))
            .Where(o => o.Config.TaskTypeId.HasValue).ToList();
        var candidates = await OwnedCandidatesAsync(parent.WorkflowDefinitionId, settings, owners.Select(o => o.Config.VersionId).OfType<Guid>().ToArray(), ct);
        var children = owners.Select(o => (o.NodeKey, TypeId: o.Config.TaskTypeId!.Value,
            Child: ResolveOwned(candidates[(o.NodeKey, o.Config.TaskTypeId.Value)], parent.IsDraft, o.Config.VersionId))).Where(o => o.Child != null).ToList();
        var ids = children.Select(o => o.Child!.VersionId).Distinct().ToArray();
        var nodes = await db.ActivityDefinitions.AsNoTracking().Where(n => ids.Contains(n.WorkflowVersionId))
            .OrderBy(n => n.PositionY).ThenBy(n => n.PositionX).ThenBy(n => n.NodeKey)
            .Select(n => new { n.Id, n.WorkflowVersionId, n.NodeKey, n.Name, n.NameAr, n.ActivityType, n.ConfigurationJson }).ToListAsync(ct);
        var edges = await db.WorkflowTransitions.AsNoTracking().Where(e => ids.Contains(e.WorkflowVersionId)).OrderBy(e => e.Priority).ThenBy(e => e.TransitionKey)
            .Select(e => new { e.FromActivityDefinitionId, e.ToActivityDefinitionId }).ToListAsync(ct);
        var keys = nodes.ToDictionary(n => n.Id, n => n.NodeKey);
        var next = edges.Where(e => keys.ContainsKey(e.ToActivityDefinitionId)).ToLookup(e => e.FromActivityDefinitionId, e => keys[e.ToActivityDefinitionId]);
        var outlines = nodes.ToLookup(n => n.WorkflowVersionId, n => new ChildOutlineNode(n.NodeKey, n.Name, n.NameAr, n.ActivityType.ToString(),
            next[n.Id].ToList(), (IntegrationJson.Read<BusinessActivityConfiguration>(n.ConfigurationJson).Events ?? []).Where(e => e != null).Select(e => e.Name).ToList()));
        return Result.Success<IReadOnlyDictionary<string, ChildOutline>>(children.ToDictionary(o => o.NodeKey,
            o => new ChildOutline(o.TypeId, outlines[o.Child!.VersionId].ToList())));
    }

}
