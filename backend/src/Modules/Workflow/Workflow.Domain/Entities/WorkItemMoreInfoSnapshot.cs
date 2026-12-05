using NWFM.Shared.MultiTenancy;

namespace Workflow.Domain.Entities;

/// <summary>One immutable capture for a step execution, including its pinned source receipts.</summary>
public sealed class WorkItemMoreInfoSnapshot : ITenantAware
{
    public Guid ActivityInstanceId { get; private set; }
    public Guid OrganizationId { get; private set; }
    public Guid WorkItemId { get; private set; }
    public Guid WorkflowVersionId { get; private set; }
    public DateTime CapturedAt { get; private set; }
    public string SectionsJson { get; private set; } = "[]";

    private WorkItemMoreInfoSnapshot() { }

    public static WorkItemMoreInfoSnapshot Create(WorkItem item, Guid versionId, string sectionsJson) => new()
    {
        ActivityInstanceId = item.ActivityInstanceId,
        OrganizationId = item.OrganizationId,
        WorkItemId = item.Id,
        WorkflowVersionId = versionId,
        CapturedAt = item.CreatedAt,
        SectionsJson = sectionsJson
    };
}
