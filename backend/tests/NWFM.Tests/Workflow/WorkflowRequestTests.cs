namespace NWFM.Tests.Modules.Workflow;

using FluentAssertions;
using global::Workflow.Domain.Entities;
using global::Workflow.Domain.Enums;

public sealed class WorkflowRequestTests
{
    [Fact]
    public void Create_SetsRequestNumberAndRunningStatus()
    {
        var orgId = Guid.NewGuid();
        var instanceId = Guid.NewGuid();
        var now = DateTime.UtcNow;

        var request = WorkflowRequest.Create(
            orgId, "WF-2026-000001", Guid.NewGuid(), instanceId,
            "ConsentRequest", instanceId.ToString(), "Consent", "Consent Request",
            now, WorkflowInstanceStatus.Running, "ConsentRequest.Created", now);

        request.RequestNumber.Should().Be("WF-2026-000001");
        request.Status.Should().Be(WorkflowInstanceStatus.Running);
        request.OrganizationId.Should().Be(orgId);
    }

    [Fact]
    public void SyncCurrentTask_ReplacesTheCurrentTaskAndClaimant()
    {
        var request = WorkflowRequest.Create(
            Guid.NewGuid(), "WF-2026-000002", Guid.NewGuid(), Guid.NewGuid(),
            "ConsentRequest", "e1", "Consent", "Consent Request",
            DateTime.UtcNow, WorkflowInstanceStatus.Running, "ConsentRequest.Created", DateTime.UtcNow);

        var now = DateTime.UtcNow;

        request.SyncCurrentTask(Guid.NewGuid(), "Review", null, 60, now.AddHours(1), null, now);
        request.CurrentClaimedByUserId.Should().BeNull();

        var claimant = Guid.NewGuid();
        request.SyncCurrentTask(Guid.NewGuid(), "Approve", null, 30, now.AddHours(2), claimant, now.AddMinutes(1));
        request.CurrentClaimedByUserId.Should().Be(claimant);
        request.CurrentActivityNameEn.Should().Be("Approve");
    }

    [Fact]
    public void SyncStatus_Completed_ClearsActiveSlaClock()
    {
        var request = WorkflowRequest.Create(
            Guid.NewGuid(), "WF-2026-000003", Guid.NewGuid(), Guid.NewGuid(),
            "ConsentRequest", "e1", "Consent", "Consent Request",
            DateTime.UtcNow, WorkflowInstanceStatus.Running, "ConsentRequest.Created", DateTime.UtcNow);

        var now = DateTime.UtcNow;
        request.SyncCurrentTask(Guid.NewGuid(), "Review", null, 60, now.AddHours(1), Guid.NewGuid(), now);
        request.SyncStatus(WorkflowInstanceStatus.Completed, now, now);

        request.Status.Should().Be(WorkflowInstanceStatus.Completed);
        request.CurrentTaskDueAtUtc.Should().BeNull();
        request.CurrentClaimedByUserId.Should().BeNull();
        request.CompletedAtUtc.Should().Be(now);
    }

    [Fact]
    public void SyncAssignment_ChangesTheClaimant()
    {
        var request = WorkflowRequest.Create(
            Guid.NewGuid(), "WF-2026-000004", Guid.NewGuid(), Guid.NewGuid(),
            "ConsentRequest", "e1", "Consent", "Consent Request",
            DateTime.UtcNow, WorkflowInstanceStatus.Running, "ConsentRequest.Created", DateTime.UtcNow);
        var delegateId = Guid.NewGuid();

        request.SyncAssignment(null, DateTime.UtcNow);
        request.SyncAssignment(delegateId, DateTime.UtcNow.AddMinutes(1));

        request.CurrentClaimedByUserId.Should().Be(delegateId);
    }

    [Fact]
    public void WorkflowRequest_ImplementsITenantAware()
    {
        typeof(WorkflowRequest).Should().Implement<NWFM.Shared.MultiTenancy.ITenantAware>();
    }
}
