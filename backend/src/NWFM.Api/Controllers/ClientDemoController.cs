namespace NWFM.Api.Controllers;

using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using NWFM.Api.Services;
using NWFM.Shared.Abstractions;
using NWFM.Shared.Constants;

/// <summary>
/// Seeds the client demonstration flow on demand. Administrators only, and only in Development or
/// where <c>ClientDemo:Enabled</c> is true, because it writes configuration and starts requests.
/// </summary>
[ApiController]
[Authorize(Roles = NwfmRoles.Administrator)]
[Route("api/demo")]
public sealed class ClientDemoController(
    ClientDemoSeed seed,
    IWorkflowActorContext actor,
    IWebHostEnvironment environment,
    IConfiguration configuration) : ControllerBase
{
    /// <summary>Creates (or reuses) the Meter Replacement Technical Inspection and Corrective Maintenance flows and starts <paramref name="samples"/> sample requests (0-10) for each.</summary>
    [HttpPost("seed")]
    public async Task<ActionResult<IReadOnlyList<ClientDemoSeedResult>>> Seed([FromQuery] int samples = 3, CancellationToken ct = default)
    {
        if (!environment.IsDevelopment() && !configuration.GetValue<bool>("ClientDemo:Enabled"))
            return NotFound();
        if (samples is < 0 or > 10)
            return BadRequest(new { error = "samples must be between 0 and 10." });
        try
        {
            return Ok(await seed.SeedAsync(actor.ActorId, samples, ct));
        }
        catch (InvalidOperationException ex)
        {
            return BadRequest(new { error = ex.Message });
        }
    }
}
