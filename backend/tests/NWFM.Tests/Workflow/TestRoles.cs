namespace NWFM.Tests.Modules.Workflow;

using global::Workflow.Application.Abstractions;
using global::Workflow.Domain.Entities;
using Moq;

/// <summary>Role access for tests that are not about who may act: every user holds the assigned role.</summary>
internal static class TestRoles
{
    public static IWorkflowRoleAssignments AllowAll()
    {
        var roles = new Mock<IWorkflowRoleAssignments>();
        roles.Setup(r => r.CanAccessAsync(It.IsAny<WorkItem>(), It.IsAny<Guid>(), It.IsAny<CancellationToken>())).ReturnsAsync(true);
        roles.Setup(r => r.CreateCandidatesAsync(It.IsAny<Guid>(), It.IsAny<Guid>(), It.IsAny<IReadOnlyList<Guid>>(), It.IsAny<DateTime>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Array.Empty<WorkItemCandidate>());
        roles.Setup(r => r.NamesAsync(It.IsAny<IReadOnlyCollection<Guid>>(), It.IsAny<CancellationToken>())).ReturnsAsync(new Dictionary<Guid, string>());
        return roles.Object;
    }
}
