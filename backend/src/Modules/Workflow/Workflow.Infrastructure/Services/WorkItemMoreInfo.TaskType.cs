using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using NWFM.Shared.Constants;
using NWFM.Shared.Integration.Workflow;
using NWFM.Shared.Results;
using Workflow.Application.Integrations;
using Workflow.Application.Mapping;
using Workflow.Application.Workspace;
using Workflow.Domain.Entities;
using Workflow.Domain.Enums;

namespace Workflow.Infrastructure.Services;

internal sealed partial class WorkItemMoreInfo
{
    public async Task<Result<TaskTypeMoreInfoDto>> ReadTaskTypeAsync(Guid organizationId, Guid instanceId,
        Guid executionId, Guid actor, CancellationToken ct)
    {
        var enabled = gate.EnsureEnabled();
        if (enabled.IsFailure) return Result.Failure<TaskTypeMoreInfoDto>(enabled.Error);

        var viewer = await actors.GetAsync(actor, ct);
        if (viewer is null || !viewer.HasPermission(NwfmPolicies.ViewInstances)) return HiddenTaskType();

        var instance = await FindTaskTypeRootAsync(organizationId, instanceId, viewer, ct);
        if (instance is null) return HiddenTaskType();
        var destination = await TaskTypeExecutions(instance).SingleOrDefaultAsync(row => row.Execution.Id == executionId, ct);
        if (destination is null) return HiddenTaskType();
        return await ReadTaskTypeAsync(instance, destination, actor, viewer, ct) is { } info
            ? Result.Success(info) : HiddenTaskType();
    }

    public async Task<Result<IReadOnlyList<TaskTypeMoreInfoDto>>> ReadInstanceTaskTypesAsync(Guid organizationId, Guid instanceId,
        Guid actor, CancellationToken ct)
    {
        var enabled = gate.EnsureEnabled();
        if (enabled.IsFailure) return Result.Failure<IReadOnlyList<TaskTypeMoreInfoDto>>(enabled.Error);
        var viewer = await actors.GetAsync(actor, ct);
        var instance = viewer is null || !viewer.HasPermission(NwfmPolicies.ViewInstances)
            ? null : await FindTaskTypeRootAsync(organizationId, instanceId, viewer, ct);
        if (instance is null) return Result.Failure<IReadOnlyList<TaskTypeMoreInfoDto>>(HiddenTaskType().Error);

        var visits = await TaskTypeExecutions(instance).OrderBy(row => row.Execution.StartedAt)
            .ThenBy(row => row.Execution.Id).ToListAsync(ct);
        var results = new List<TaskTypeMoreInfoDto>(visits.Count);
        foreach (var visit in visits)
            if (await ReadTaskTypeAsync(instance, visit, actor, viewer!, ct) is { } info) results.Add(info);
        return Result.Success<IReadOnlyList<TaskTypeMoreInfoDto>>(results);
    }

    private async Task<WorkflowInstance?> FindTaskTypeRootAsync(Guid organizationId, Guid instanceId, WorkflowActorAccess viewer, CancellationToken ct)
    {
        var instance = await db.WorkflowInstances.AsNoTracking().SingleOrDefaultAsync(i => i.Id == instanceId
            && i.OrganizationId == organizationId && i.ParentInstanceId == null, ct);
        return instance is not null && await CanViewInstanceAsync(instance, viewer, ct) ? instance : null;
    }

    private sealed class TaskTypeExecution
    {
        public required ActivityInstance Execution { get; init; }
        public required WorkflowVersion Version { get; init; }
        public string? ConfigurationJson { get; init; }
    }

    private IQueryable<TaskTypeExecution> TaskTypeExecutions(WorkflowInstance instance) =>
        from execution in db.ActivityInstances.AsNoTracking()
        join node in db.ActivityDefinitions.AsNoTracking()
            on new { Version = instance.PinnedWorkflowVersionId, Key = execution.ActivityNodeKey }
            equals new { Version = node.WorkflowVersionId, Key = node.NodeKey }
        join version in db.WorkflowVersions.AsNoTracking() on node.WorkflowVersionId equals version.Id
        where execution.WorkflowInstanceId == instance.Id && execution.OrganizationId == instance.OrganizationId
            && node.ActivityType == ActivityType.MainActivity && execution.Status != ActivityInstanceStatus.Pending
        select new TaskTypeExecution { Execution = execution, Version = version, ConfigurationJson = node.ConfigurationJson };

    private async Task<TaskTypeMoreInfoDto?> ReadTaskTypeAsync(WorkflowInstance instance, TaskTypeExecution visit, Guid actor,
        WorkflowActorAccess viewer, CancellationToken ct)
    {
        var settings = WorkflowWorkspaceDefinition.Read(visit.Version.WorkspaceJson);
        var config = IntegrationJson.Read<BusinessActivityConfiguration>(visit.ConfigurationJson);
        if (settings is not { IsHierarchical: true, Kind: WorkflowWorkspaceDefinition.MainKind }
            || config.TaskTypeId is not Guid taskTypeId ||
            !WorkflowScopeFilter.Allows(instance, viewer.Scope, config.DepartmentCode, config.FieldActivityCode)) return null;

        var execution = visit.Execution;
        var (state, stored) = await ReadTaskTypeSectionsAsync(instance, visit.Version, settings, execution, ct);
        if (execution.Status == ActivityInstanceStatus.Active)
        {
            // Discard a live read if a completion committed while the source values were being loaded.
            var current = await db.ActivityInstances.AsNoTracking().SingleAsync(a => a.Id == execution.Id, ct);
            if (current.Status != execution.Status)
            {
                execution = current;
                (state, stored) = await ReadTaskTypeSectionsAsync(instance, visit.Version, settings, execution, ct);
            }
        }
        var readAccess = new MappingSourceResolver.MoreInfoReadAccess(instance.PinnedWorkflowVersionId);
        var sections = new List<WorkItemMoreInfoSectionDto>(stored.Count);
        foreach (var section in stored)
        {
            var fields = new List<WorkItemMoreInfoFieldDto>(section.Fields.Count);
            foreach (var field in section.Fields)
                fields.Add(await ReadFieldAsync(field, instance.OrganizationId, actor, readAccess, ct));
            sections.Add(new(section.Id, section.TitleEn, section.TitleAr, fields));
        }
        return new(taskTypeId, execution.Id, execution.Name, state, sections, execution.ActivityNodeKey, execution.Status.ToString(),
            AsUtc(execution.StartedAt), (execution.CompletedAt ?? execution.FailedAt) is DateTime ended ? AsUtc(ended) : null);
    }

    private static DateTime AsUtc(DateTime at) => DateTime.SpecifyKind(at, DateTimeKind.Utc);

    internal async Task CaptureTaskTypeAsync(WorkflowInstance instance, WorkflowVersion version, ActivityInstance execution, CancellationToken ct)
    {
        if (instance.ParentInstanceId is not null || execution.ActivityType != ActivityType.MainActivity
            || execution.MoreInfoSnapshotJson is not null
            || WorkflowWorkspaceDefinition.Read(version.WorkspaceJson) is not { IsHierarchical: true, Kind: WorkflowWorkspaceDefinition.MainKind } settings)
            return;
        var (state, sections) = await ReadTaskTypeSectionsAsync(instance, version, settings, execution, ct);
        execution.CaptureMoreInfo(JsonSerializer.Serialize(new StoredTaskType(state, sections), IntegrationJson.Options));
    }

    private sealed record StoredTaskType(string State, List<StoredSection> Sections);

    private async Task<(string State, List<StoredSection> Sections)> ReadTaskTypeSectionsAsync(WorkflowInstance instance,
        WorkflowVersion version, WorkflowWorkspaceDefinition settings, ActivityInstance execution, CancellationToken ct)
    {
        if (execution.MoreInfoSnapshotJson is { } json)
        {
            var stored = JsonSerializer.Deserialize<StoredTaskType>(json, IntegrationJson.Options)
                ?? throw new JsonException("Stored Task Type More Info is missing.");
            return (stored.State == "Active" ? "Historical" : stored.State, stored.Sections);
        }
        IReadOnlyDictionary<string, MoreInfoLayout> layouts;
        try { layouts = MoreInfoLayout.ReadTaskTypes(settings); }
        catch (JsonException) { return ("Unavailable", []); }
        var children = await db.WorkflowInstances.AsNoTracking()
            .Where(child => child.OrganizationId == instance.OrganizationId && child.ParentInstanceId == instance.Id
                && child.ParentActivityInstanceId == execution.Id)
            .Take(2).ToListAsync(ct);
        var child = children.Count == 1 ? children[0] : null;
        if (!layouts.TryGetValue(execution.ActivityNodeKey, out var layout) && child is not null)
        {
            // Previously published designs may still store their layout in the owned child.
            var legacy = await db.WorkflowVersions.AsNoTracking().Where(v => v.Id == child.PinnedWorkflowVersionId)
                .Select(v => v.WorkspaceJson).SingleAsync(ct);
            try { layout = MoreInfoLayout.Read(WorkflowWorkspaceDefinition.Read(legacy)); }
            catch (JsonException) { return ("Unavailable", []); }
        }
        if (layout is null || layout.Sections.Count == 0) return ("Unconfigured", []);
        if (layout.TreeRoot is { } pin && (version.Id != pin.WorkflowVersionId || version.WorkflowDefinitionId != pin.WorkflowDefinitionId))
            return ("Unavailable", []);

        DateTime? ended = execution.CompletedAt ?? execution.FailedAt;
        var capture = new MappingSourceResolver.MoreInfoCapture();
        var sections = new List<StoredSection>(layout.Sections.Count);
        foreach (var section in layout.Sections)
        {
            var fields = new List<StoredField>(section.Fields.Count);
            foreach (var field in section.Fields)
            {
                ResolvedMappingSource? receipt = null;
                var state = "Restricted";
                if (instance.StartedByUserId is Guid initiator)
                {
                    try
                    {
                        receipt = await resolver.ResolveMoreInfoAsync(instance, execution.Id, field, initiator, ct, capture, child, ended);
                        state = receipt.State;
                    }
                    catch (UnauthorizedAccessException) { }
                    catch (Exception exception) when (exception is FormatException or JsonException) { state = "Unavailable"; }
                }
                fields.Add(new(field.Id, field.LabelEn, field.LabelAr, state, receipt, field.Placement));
            }
            sections.Add(new(section.Id, section.LabelEn, section.LabelAr, fields));
        }
        return (ended is null ? "Active" : "Historical", sections);
    }

    public async Task<Result<TaskTypeMoreInfoDto>> ReadTaskTypeForWorkItemAsync(Guid organizationId, Guid itemId,
        Guid actor, CancellationToken ct)
    {
        var viewer = await actors.GetAsync(actor, ct);
        if (viewer is null || !viewer.HasPermission(NwfmPolicies.ViewInstances)) return HiddenTaskType();
        var destination = await (from item in db.WorkItems.AsNoTracking()
                                 join instance in db.WorkflowInstances.AsNoTracking() on item.WorkflowInstanceId equals instance.Id
                                 join execution in db.ActivityInstances.AsNoTracking() on item.ActivityInstanceId equals execution.Id
                                 join node in db.ActivityDefinitions.AsNoTracking()
                                     on new { Version = instance.PinnedWorkflowVersionId, Key = execution.ActivityNodeKey }
                                     equals new { Version = node.WorkflowVersionId, Key = node.NodeKey }
                                 where item.Id == itemId && item.OrganizationId == organizationId && instance.OrganizationId == organizationId
                                     && execution.WorkflowInstanceId == instance.Id && execution.OrganizationId == organizationId
                                 select new { Instance = instance, Node = node }).SingleOrDefaultAsync(ct);
        if (destination is null || destination.Instance.ParentInstanceId is not Guid parent
            || destination.Instance.ParentActivityInstanceId is not Guid owner
            || !await CanViewInstanceAsync(destination.Instance, viewer, ct))
            return HiddenTaskType();
        var config = IntegrationJson.Read<BusinessActivityConfiguration>(destination.Node.ConfigurationJson);
        if (!WorkflowScopeFilter.Allows(destination.Instance, viewer.Scope, config.DepartmentCode, config.FieldActivityCode))
            return HiddenTaskType();
        return await ReadTaskTypeAsync(organizationId, parent, owner, actor, ct);
    }

    private static Result<TaskTypeMoreInfoDto> HiddenTaskType() =>
        Result.Failure<TaskTypeMoreInfoDto>(new("Workflow.TaskType.NotFound", "The Task Type execution is unavailable."));
}
