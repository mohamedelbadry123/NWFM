namespace Workflow.Domain.Entities;

using NWFM.Shared.Domain;
using NWFM.Shared.Exceptions;
using NWFM.Shared.Integration.Workflow;
using NWFM.Shared.MultiTenancy;
using NWFM.Shared.Organization;
using Workflow.Domain.Enums;

/// <summary>
/// A running (or completed) execution of a workflow version for a specific business entity
/// within a tenant. Pinned to a single Published version at start time — never re-pinned.
/// Runtime never executes a Draft version.
/// </summary>
public sealed class WorkflowInstance : Entity, ITenantAware
{
    public WorkflowLookupItem? BusinessStatus { get; private set; }
    public void SetBusinessStatus(WorkflowLookupItem status) => BusinessStatus = status;

    public Guid OrganizationId { get; private set; }
    public Guid WorkflowBindingId { get; private set; }
    public Guid PinnedWorkflowVersionId { get; private set; }

    /// <summary>
    /// Composite deduplication key: sha256(bindingId + businessEntityId) stored as a string.
    /// Unique per organization to prevent duplicate starts for the same business event.
    /// </summary>
    public string IdempotencyKey { get; private set; } = string.Empty;

    /// <summary>Foreign key into the triggering module's entity (e.g. ConsentRequest.Id). Not a DB FK.</summary>
    public string BusinessEntityId { get; private set; } = string.Empty;

    /// <summary>Optional human-readable correlation identifier surfaced in the UI.</summary>
    public string? CorrelationId { get; private set; }

    public WorkflowInstanceStatus Status { get; private set; }

    public DateTime StartedAt { get; private set; }
    public DateTime? CompletedAt { get; private set; }
    public DateTime? CancelledAt { get; private set; }
    public DateTime? SuspendedAt { get; private set; }
    /// <summary>Start of the current status interval. Null on historical rows without authoritative evidence.</summary>
    public DateTime? StatusEnteredAt { get; private set; }

    public string? FailureReason { get; private set; }

    /// <summary>Null for system-initiated instances (Consent shadow trigger).</summary>
    public Guid? StartedByUserId { get; private set; }

    /// <summary>NodeKey of the activity the engine is currently executing or has pending.</summary>
    public string CurrentActivityNodeKey { get; private set; } = string.Empty;

    /// <summary>When set, this instance was started by a CallActivity on the parent instance.</summary>
    public Guid? ParentInstanceId { get; private set; }

    /// <summary>NodeKey of the CallActivity on the parent that spawned this child.</summary>
    public string? ParentActivityNodeKey { get; private set; }
    public Guid? ParentActivityInstanceId { get; private set; }
    public const int OrgCodeMaxLength = 50;

    /// <summary>
    /// Where the work sits in the shared org hierarchy — the main workflow's location, copied into every
    /// child so the whole tree answers to one place. Null codes on instances started outside the workspace.
    /// </summary>
    public string? ClusterCode { get; private set; }
    public string? CbuCode { get; private set; }
    public string? BranchCode { get; private set; }
    public string? OperationAreaCode { get; private set; }
    public OrgLocation Location => new(ClusterCode, CbuCode, BranchCode, OperationAreaCode);
    public bool IsDemo { get; private set; }
    public void SetExecutionContext(OrgLocation? location, bool isDemo)
    {
        var place = location?.Normalized() ?? OrgLocation.Empty;
        if (new[] { place.ClusterCode, place.CbuCode, place.BranchCode, place.OperationAreaCode }.Any(c => c?.Length > OrgCodeMaxLength))
            throw new DomainException($"Organization codes cannot exceed {OrgCodeMaxLength} characters.");
        (ClusterCode, CbuCode, BranchCode, OperationAreaCode) = (place.ClusterCode, place.CbuCode, place.BranchCode, place.OperationAreaCode);
        IsDemo = isDemo;
    }
    public void AttachParentActivity(Guid? activityInstanceId) => ParentActivityInstanceId = activityInstanceId;

    public const int AddressMaxLength = 250;
    public const int NotesMaxLength = 1000;
    public const int ReferenceMaxLength = 256;
    public static readonly string[] Priorities = ["LOW", "NORMAL", "HIGH", "URGENT"];

    /// <summary>The point the work is about, as picked on the map. Null on instances started without one.</summary>
    public decimal? Latitude { get; private set; }
    public decimal? Longitude { get; private set; }
    public string? Address { get; private set; }
    /// <summary>The department the request is filed under (an org lookup code), when one was given.</summary>
    public string? DepartmentCode { get; private set; }
    /// <summary>One of <see cref="Priorities"/>; NORMAL unless the starter chose otherwise.</summary>
    public string Priority { get; private set; } = "NORMAL";
    /// <summary>The target date for the whole request, separate from each step's SLA.</summary>
    public DateTime? DueAt { get; private set; }
    public string? Notes { get; private set; }

    /// <summary>The parameters the activity type asked for when this was started, as the form-builder schema it was filled against.</summary>
    public string? ParametersSchemaJson { get; private set; }

    /// <summary>The answers given to <see cref="ParametersSchemaJson"/>, as a JSON object keyed by field name.</summary>
    public string? ParametersJson { get; private set; }

    /// <summary>
    /// The request's main data: what it is about and where. Validated like a field task's location —
    /// a point inside ±90/±180 that is not 0,0 — so a missing pin is never stored as the Gulf of Guinea.
    /// </summary>
    public void SetMainData(string? reference, decimal? latitude, decimal? longitude, string? address,
        string? departmentCode, string? priority, DateTime? dueAt, string? notes, DateTime updatedAt)
    {
        var level = ValidateMainData(reference, latitude, longitude, address, departmentCode, priority, notes);
        reference = Clean(reference);
        address = Clean(address);
        departmentCode = Clean(departmentCode);
        notes = Clean(notes);
        CorrelationId = reference;
        Latitude = latitude is null ? null : Math.Round(latitude.Value, 6);
        Longitude = longitude is null ? null : Math.Round(longitude.Value, 6);
        Address = address;
        DepartmentCode = departmentCode;
        Priority = level;
        DueAt = dueAt;
        Notes = notes;
        SetUpdated(updatedAt);
    }

    /// <summary>Records the activity type's parameters and what was answered. Both are kept, so a later change to the type never rewrites this activity.</summary>
    public void SetParameters(string? schemaJson, string? valuesJson, DateTime updatedAt)
    {
        ParametersSchemaJson = string.IsNullOrWhiteSpace(schemaJson) ? null : schemaJson;
        ParametersJson = string.IsNullOrWhiteSpace(valuesJson) ? null : valuesJson;
        SetUpdated(updatedAt);
    }

    /// <summary>Checks main data without applying it; returns the normalized priority. Throws <see cref="DomainException"/>.</summary>
    public static string ValidateMainData(string? reference, decimal? latitude, decimal? longitude, string? address,
        string? departmentCode, string? priority, string? notes)
    {
        reference = Clean(reference);
        address = Clean(address);
        departmentCode = Clean(departmentCode);
        notes = Clean(notes);
        var level = string.IsNullOrWhiteSpace(priority) ? "NORMAL" : priority.Trim().ToUpperInvariant();
        if (!Priorities.Contains(level)) throw new DomainException("Choose a priority of Low, Normal, High or Urgent.");
        if (latitude is null != longitude is null) throw new DomainException("Give both latitude and longitude, or neither.");
        if (latitude is { } lat && (lat < -90 || lat > 90)) throw new DomainException("Latitude must be between -90 and 90.");
        if (longitude is { } lng && (lng < -180 || lng > 180)) throw new DomainException("Longitude must be between -180 and 180.");
        if (latitude == 0 && longitude == 0) throw new DomainException("Pick the location on the map; 0, 0 is not a valid point.");
        if (reference?.Length > ReferenceMaxLength) throw new DomainException($"The reference cannot exceed {ReferenceMaxLength} characters.");
        if (address?.Length > AddressMaxLength) throw new DomainException($"The address cannot exceed {AddressMaxLength} characters.");
        if (departmentCode?.Length > OrgCodeMaxLength) throw new DomainException($"The department code cannot exceed {OrgCodeMaxLength} characters.");
        if (notes?.Length > NotesMaxLength) throw new DomainException($"Notes cannot exceed {NotesMaxLength} characters.");
        return level;
    }

    /// <summary>Moves the request (and, through the caller, its children) to another place in the hierarchy.</summary>
    public void MoveTo(OrgLocation location, DateTime updatedAt)
    {
        SetExecutionContext(location, IsDemo);
        SetUpdated(updatedAt);
    }

    private static string? Clean(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();

    public byte[] RowVersion { get; private set; } = [];

    private WorkflowInstance() { }

    public static WorkflowInstance Start(
        Guid organizationId,
        Guid workflowBindingId,
        Guid pinnedWorkflowVersionId,
        string idempotencyKey,
        string businessEntityId,
        string currentActivityNodeKey,
        DateTime startedAt,
        string? correlationId = null,
        Guid? startedByUserId = null,
        Guid? parentInstanceId = null,
        string? parentActivityNodeKey = null)
    {
        return new WorkflowInstance
        {
            Id = Guid.NewGuid(),
            OrganizationId = organizationId,
            WorkflowBindingId = workflowBindingId,
            PinnedWorkflowVersionId = pinnedWorkflowVersionId,
            IdempotencyKey = idempotencyKey,
            BusinessEntityId = businessEntityId,
            CorrelationId = correlationId,
            Status = WorkflowInstanceStatus.Running,
            StartedAt = startedAt,
            StatusEnteredAt = startedAt,
            StartedByUserId = startedByUserId,
            CurrentActivityNodeKey = currentActivityNodeKey,
            ParentInstanceId = parentInstanceId,
            ParentActivityNodeKey = parentActivityNodeKey,
            CreatedAt = startedAt,
        };
    }

    public void AdvanceTo(string nodeKey, DateTime updatedAt)
    {
        CurrentActivityNodeKey = nodeKey;
        SetUpdated(updatedAt);
    }

    public void Complete(DateTime completedAt)
    {
        if (Status == WorkflowInstanceStatus.Completed) return;
        StatusEnteredAt = completedAt;
        Status = WorkflowInstanceStatus.Completed;
        CompletedAt = completedAt;
        SetUpdated(completedAt);
    }

    public void Cancel(DateTime cancelledAt)
    {
        if (Status == WorkflowInstanceStatus.Cancelled) return;
        StatusEnteredAt = cancelledAt;
        Status = WorkflowInstanceStatus.Cancelled;
        CancelledAt = cancelledAt;
        SetUpdated(cancelledAt);
    }

    public void Suspend(DateTime suspendedAt)
    {
        if (Status == WorkflowInstanceStatus.Suspended) return;
        StatusEnteredAt = suspendedAt;
        Status = WorkflowInstanceStatus.Suspended;
        SuspendedAt = suspendedAt;
        SetUpdated(suspendedAt);
    }

    public void Resume(DateTime updatedAt)
    {
        if (Status != WorkflowInstanceStatus.Running) StatusEnteredAt = updatedAt;
        Status = WorkflowInstanceStatus.Running;
        SuspendedAt = null;
        FailureReason = null;
        SetUpdated(updatedAt);
    }

    public void Fail(string reason, DateTime failedAt)
    {
        if (Status != WorkflowInstanceStatus.Failed) StatusEnteredAt = failedAt;
        Status = WorkflowInstanceStatus.Failed;
        FailureReason = reason;
        SetUpdated(failedAt);
    }
}
