using System.Text.Json.Nodes;
using Auth.Domain.Constants;
using Auth.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;

namespace NWFM.Api.Services;

/// <summary>The account roles the example workflows assign their steps to; steps are taken by role, never by group.</summary>
internal static class DemoRoles
{
    /// <summary>Supervisors (the seeded operator) and administrators may take every example step.</summary>
    public static async Task<Guid[]> StepRolesAsync(AuthDbContext auth, CancellationToken ct = default)
    {
        var roles = await auth.Roles.AsNoTracking()
            .Where(r => r.Name == Roles.Supervisor || r.Name == Roles.Administrator)
            .Select(r => r.Id).ToArrayAsync(ct);
        return roles.Length > 0 ? roles : throw new InvalidOperationException("The Supervisor and Administrator roles must exist before the example workflows are seeded.");
    }

    /// <summary>The step's configuration JSON with its assigned roles added.</summary>
    public static string Configure(string? configurationJson, Guid[] roleIds)
    {
        var json = JsonNode.Parse(string.IsNullOrWhiteSpace(configurationJson) ? "{}" : configurationJson)!.AsObject();
        json["assignmentRoleIds"] = new JsonArray(roleIds.Select(id => (JsonNode?)JsonValue.Create(id.ToString())).ToArray());
        return json.ToJsonString();
    }
}
