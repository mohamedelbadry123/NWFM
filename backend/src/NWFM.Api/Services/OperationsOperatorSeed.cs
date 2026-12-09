using Auth.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using NWFM.Shared.Abstractions;
using Workflow.Domain.Entities;
using Workflow.Infrastructure.Persistence;

namespace NWFM.Api.Services;

/// <summary>
/// Makes the seeded operations account a real workflow participant, so it can take tasks in the
/// operations application as itself. Additive only: it joins the example groups the seeds created and
/// never touches a group an administrator made.
/// </summary>
public static class OperationsOperatorSeed
{
    public const string UserName = "operator@localhost";

    /// <summary>The assignment groups created by the database and demo seeds.</summary>
    public static readonly string[] SeededGroupCodes =
        ["REVIEWERS", "UNRC-LOCAL", "DEMO-WORKSPACE-0", "DEMO-WORKSPACE-1", "DEMO-WORKSPACE-2", "DEMO-OPS-TEAM"];

    public static async Task InitializeAsync(IServiceProvider services)
    {
        var auth = services.GetRequiredService<AuthDbContext>();
        var db = services.GetRequiredService<WorkflowDbContext>();
        var tenant = services.GetRequiredService<ICurrentTenant>().OrganizationId;
        var now = DateTime.UtcNow;

        var operatorId = await auth.Users.Where(u => u.UserName == UserName).Select(u => (Guid?)u.Id).SingleOrDefaultAsync();
        if (operatorId is not Guid userId) return;

        var participant = await db.Participants.SingleOrDefaultAsync(p => p.UserId == userId);
        if (participant is null)
        {
            participant = WorkflowParticipant.Create(tenant, userId, "Operations operator", UserName, now, "مشغل العمليات");
            db.Participants.Add(participant);
            await db.SaveChangesAsync();
        }

        var groups = await db.AssignmentGroups.Where(g => SeededGroupCodes.Contains(g.Code)).Select(g => g.Id).ToListAsync();
        foreach (var groupId in groups)
            if (!await db.GroupMembers.AnyAsync(m => m.AssignmentGroupId == groupId && m.ParticipantId == participant.Id))
                db.GroupMembers.Add(WorkflowGroupMember.Create(groupId, participant.Id, canClaim: true, isPrimary: false, now));
        await db.SaveChangesAsync();
    }
}
