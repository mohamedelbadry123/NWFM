using NWFM.Shared.MultiTenancy;

namespace Workflow.Domain.Entities;

/// <summary>Initial non-sensitive inputs for a version 3 workflow, which has no routing input scope.</summary>
public sealed class WorkflowMoreInfoInputs : ITenantAware
{
    public Guid WorkflowInstanceId { get; private set; }
    public Guid OrganizationId { get; private set; }
    public string ValuesJson { get; private set; } = "{}";

    private WorkflowMoreInfoInputs() { }

    public static WorkflowMoreInfoInputs Capture(WorkflowInstance instance, string valuesJson) => new()
    {
        WorkflowInstanceId = instance.Id,
        OrganizationId = instance.OrganizationId,
        ValuesJson = valuesJson
    };
}
