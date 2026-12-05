using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Workflow.Application.Integrations;
using Workflow.Application.Mapping;
using Workflow.Application.Workspace;
using Workflow.Domain.Entities;
using Workflow.Domain.Enums;

namespace Workflow.Infrastructure.Services;

internal sealed partial class DesignerMappingCatalog
{
    public async Task<IReadOnlyList<MappingDefinitionChoice>> MoreInfoParentsAsync(Guid definitionId, Guid versionId, CancellationToken ct)
    {
        var access = await AccessAsync(ct);
        if (access is null) return [];
        var childVersion = await (from v in db.WorkflowVersions.AsNoTracking()
                                  join d in db.WorkflowDefinitions on v.WorkflowDefinitionId equals d.Id
                                  where v.Id == versionId && d.Id == definitionId && d.OrganizationId == tenant.OrganizationId
                                  select new { v.WorkspaceJson, d.DefinitionKey }).SingleOrDefaultAsync(ct);
        if (childVersion is null) return [];
        WorkflowWorkspaceDefinition? child;
        try { child = WorkflowWorkspaceDefinition.Read(childVersion.WorkspaceJson); }
        catch (JsonException) { return []; }
        if (child is not
            {
                Kind: WorkflowWorkspaceDefinition.ChildKind, IsHierarchical: true, ParentDefinitionId: Guid parentId,
                ParentNodeKey: not null, TaskTypeId: not null
            } || !Allowed(child, access.Scope, access.Hierarchy)) return [];

        var candidates = await (from v in db.WorkflowVersions.AsNoTracking()
                                join d in db.WorkflowDefinitions on v.WorkflowDefinitionId equals d.Id
                                join a in db.ActivityDefinitions on v.Id equals a.WorkflowVersionId
                                where d.OrganizationId == tenant.OrganizationId && d.Id == parentId && d.IsActive &&
                                      (v.Status == WorkflowVersionStatus.Draft || v.Status == WorkflowVersionStatus.Published) &&
                                      a.ActivityType == ActivityType.MainActivity && a.NodeKey == child.ParentNodeKey
                                orderby v.VersionNumber descending
                                select new { v.Id, v.VersionNumber, d.Name, v.Status, v.WorkspaceJson, v.PinnedChildVersionsJson, a.ConfigurationJson }).ToListAsync(ct);
        var choices = new List<MappingDefinitionChoice>();
        foreach (var candidate in candidates)
        {
            try
            {
                var parent = WorkflowWorkspaceDefinition.Read(candidate.WorkspaceJson);
                var owner = IntegrationJson.Read<BusinessActivityConfiguration>(candidate.ConfigurationJson);
                var childPin = candidate.Status == WorkflowVersionStatus.Published
                    ? JsonSerializer.Deserialize<Dictionary<string, Guid>>(candidate.PinnedChildVersionsJson ?? "{}")?.GetValueOrDefault(child.ParentNodeKey, owner.VersionId ?? Guid.Empty)
                    : null;
                if (parent is not { Kind: WorkflowWorkspaceDefinition.MainKind, IsHierarchical: true } ||
                    !WorkflowChildMatch.SameScope(parent, child) || !Allowed(parent, access.Scope, access.Hierarchy) ||
                    owner.TaskTypeId != child.TaskTypeId || owner.DefinitionKey is not null && owner.DefinitionKey != childVersion.DefinitionKey ||
                    candidate.Status == WorkflowVersionStatus.Published && childPin != versionId) continue;
                choices.Add(new(parentId, candidate.Id, candidate.VersionNumber, candidate.Name));
            }
            catch (JsonException) { /* Invalid metadata cannot establish ownership. */ }
        }
        return choices;
    }
}
