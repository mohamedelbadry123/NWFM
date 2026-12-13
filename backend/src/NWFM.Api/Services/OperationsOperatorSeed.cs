using Auth.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using NWFM.Shared.Abstractions;
using Workflow.Domain.Entities;
using Workflow.Infrastructure.Persistence;

namespace NWFM.Api.Services;

/// <summary>
/// Makes the seeded operations account a real workflow participant, so it can take tasks in the
/// operations application as itself. Steps are assigned by account role, and the operator holds the
/// Supervisor role, so no further assignment is needed.
/// </summary>
public static class OperationsOperatorSeed
{
    public const string UserName = "operator@localhost";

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
    }
}
