using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using NWFM.Shared.Constants;
using NWFM.Shared.Integration.Workflow;
using NWFM.Shared.Results;
using Workflow.Application.Abstractions;
using Workflow.Application.Integrations;
using Workflow.Application.Mapping;
using Workflow.Application.Workspace;
using Workflow.Domain.Entities;
using Workflow.Infrastructure.Persistence;

namespace Workflow.Infrastructure.Services;

internal sealed partial class WorkItemMoreInfo(WorkflowDbContext db, MappingSourceResolver resolver,
    IWorkflowActorAccess actors, IWorkflowFeatureGate gate) : IWorkItemMoreInfo
{
    private sealed record StoredField(string Id, string LabelEn, string LabelAr, string State, ResolvedMappingSource? Receipt, MoreInfoPlacement? Placement = null);
    private sealed record StoredSection(string Id, string TitleEn, string TitleAr, List<StoredField> Fields);

    internal async Task<string> CaptureAsync(WorkItem item, MoreInfoLayout layout, CancellationToken ct)
    {
        var rootId = await WorkflowTreeGuard.RootAsync(db, item.WorkflowInstanceId, ct);
        var root = await db.WorkflowInstances.AsNoTracking().SingleAsync(i => i.Id == rootId && i.OrganizationId == item.OrganizationId, ct);
        if (layout.TreeRoot is { } pin && (root.PinnedWorkflowVersionId != pin.WorkflowVersionId
            || !await db.WorkflowVersions.AnyAsync(v => v.Id == pin.WorkflowVersionId && v.WorkflowDefinitionId == pin.WorkflowDefinitionId, ct)))
            throw new InvalidOperationException("More Info does not belong to the pinned workflow tree.");

        var sections = new List<StoredSection>();
        var capture = new MappingSourceResolver.MoreInfoCapture();
        foreach (var section in layout.Sections)
        {
            var fields = new List<StoredField>();
            foreach (var field in section.Fields)
            {
                ResolvedMappingSource? receipt = null;
                var state = "Restricted";
                if (root.StartedByUserId is Guid actor)
                {
                    try
                    {
                        receipt = await resolver.ResolveMoreInfoAsync(item, field, actor, ct, capture);
                        state = receipt.State;
                    }
                    catch (UnauthorizedAccessException) { state = "Restricted"; }
                    catch (FormatException) { state = "Unavailable"; }
                }
                fields.Add(new(field.Id, field.LabelEn, field.LabelAr, state, receipt, field.Placement));
            }
            sections.Add(new(section.Id, section.LabelEn, section.LabelAr, fields));
        }
        return JsonSerializer.Serialize(sections, IntegrationJson.Options);
    }

    public async Task<Result<WorkItemMoreInfoDto>> ReadAsync(Guid organizationId, Guid itemId, Guid actor, CancellationToken ct)
    {
        var enabled = gate.EnsureEnabled();
        if (enabled.IsFailure) return Result.Failure<WorkItemMoreInfoDto>(enabled.Error);

        var destination = await (from item in db.WorkItems.AsNoTracking()
                                 join instance in db.WorkflowInstances.AsNoTracking() on item.WorkflowInstanceId equals instance.Id
                                 join execution in db.ActivityInstances.AsNoTracking() on item.ActivityInstanceId equals execution.Id
                                 join node in db.ActivityDefinitions.AsNoTracking()
                                     on new { Version = instance.PinnedWorkflowVersionId, Key = execution.ActivityNodeKey }
                                     equals new { Version = node.WorkflowVersionId, Key = node.NodeKey }
                                 where item.Id == itemId && item.OrganizationId == organizationId && instance.OrganizationId == organizationId
                                     && execution.WorkflowInstanceId == instance.Id && execution.OrganizationId == organizationId
                                 select new { Instance = instance, item.ActivityInstanceId, node.ConfigurationJson }).SingleOrDefaultAsync(ct);
        var access = await actors.GetAsync(actor, ct);
        if (destination is null || access is null || !access.HasPermission(NwfmPolicies.ViewInstances)) return Hidden();
        var config = IntegrationJson.Read<BusinessActivityConfiguration>(destination.ConfigurationJson);
        if (!WorkflowScopeFilter.Allows(destination.Instance, access.Scope, config.DepartmentCode, config.FieldActivityCode)) return Hidden();
        if (!await CanViewInstanceAsync(destination.Instance, access, ct)) return Hidden();
        var rootId = await WorkflowTreeGuard.RootAsync(db, destination.Instance.Id, ct);
        var rootVersion = destination.Instance.PinnedWorkflowVersionId;
        if (rootId != destination.Instance.Id)
        {
            var root = await db.WorkflowInstances.AsNoTracking().SingleOrDefaultAsync(i => i.Id == rootId && i.OrganizationId == organizationId, ct);
            if (root is null || !await CanViewInstanceAsync(root, access, ct)) return Hidden();
            rootVersion = root.PinnedWorkflowVersionId;
        }

        var snapshot = await db.WorkItemMoreInfo.AsNoTracking().SingleOrDefaultAsync(s => s.OrganizationId == organizationId
            && s.ActivityInstanceId == destination.ActivityInstanceId && s.WorkItemId == itemId
            && s.WorkflowVersionId == destination.Instance.PinnedWorkflowVersionId, ct);
        if (snapshot is null) return Result.Success(new WorkItemMoreInfoDto("Unavailable", null, []));
        var stored = JsonSerializer.Deserialize<List<StoredSection>>(snapshot.SectionsJson, IntegrationJson.Options)
            ?? throw new JsonException("Stored More Info sections are missing.");
        var sections = new List<WorkItemMoreInfoSectionDto>();
        var readAccess = new MappingSourceResolver.MoreInfoReadAccess(rootVersion);
        foreach (var section in stored)
        {
            var fields = new List<WorkItemMoreInfoFieldDto>();
            foreach (var field in section.Fields)
                fields.Add(await ReadFieldAsync(field, organizationId, actor, readAccess, ct));
            sections.Add(new(section.Id, section.TitleEn, section.TitleAr, fields));
        }
        return Result.Success(new WorkItemMoreInfoDto("Captured", DateTime.SpecifyKind(snapshot.CapturedAt, DateTimeKind.Utc), sections));
    }

    private async Task<WorkItemMoreInfoFieldDto> ReadFieldAsync(StoredField field, Guid organizationId, Guid actor,
        MappingSourceResolver.MoreInfoReadAccess readAccess, CancellationToken ct)
    {
        var state = field.State;
        JsonElement? value = null;
        if (field.Receipt is { } receipt)
        {
            try
            {
                await resolver.AuthorizeMoreInfoAsync(receipt, organizationId, actor, ct, readAccess);
                if (state == "Available") value = receipt.Value;
            }
            catch (UnauthorizedAccessException) { state = "Restricted"; }
        }
        return new(field.Id, field.LabelEn, field.LabelAr, state, value, field.Placement);
    }

    private static Result<WorkItemMoreInfoDto> Hidden() =>
        Result.Failure<WorkItemMoreInfoDto>(new("Workflow.WorkItem.NotFound", "The work item is unavailable."));

    private async Task<bool> CanViewInstanceAsync(WorkflowInstance instance, WorkflowActorAccess viewer, CancellationToken ct)
    {
        var version = await (from pin in db.WorkflowVersions.AsNoTracking()
                             join definition in db.WorkflowDefinitions.AsNoTracking() on pin.WorkflowDefinitionId equals definition.Id
                             where pin.Id == instance.PinnedWorkflowVersionId && definition.OrganizationId == instance.OrganizationId
                             select new { pin.WorkspaceJson }).SingleOrDefaultAsync(ct);
        if (version is null) return false;
        var settings = WorkflowWorkspaceDefinition.Read(version.WorkspaceJson);
        if (!WorkflowScopeFilter.Allows(instance, viewer.Scope, settings?.DepartmentCode, settings?.FieldActivityCode)) return false;
        // Legacy versions and children inheriting their parent's location use the actual execution scope.
        if (settings is null) return true;
        if (settings.HasLegacyConflict) return false;
        return settings.Kind == WorkflowWorkspaceDefinition.ChildKind && !settings.HasScopeSettings
                && settings.Location == NWFM.Shared.Organization.OrgLocation.Empty
            || DesignerMappingCatalog.Allowed(settings, viewer.Scope, viewer.Hierarchy);
    }
}
