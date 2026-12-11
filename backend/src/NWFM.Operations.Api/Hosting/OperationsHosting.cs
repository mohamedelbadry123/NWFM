using System.Reflection;
using Microsoft.AspNetCore.Mvc.Controllers;

namespace NWFM.Operations.Api.Hosting;

/// <summary>
/// The operations host shares the tenant database with the management API. Background processing
/// (timers, outbox, inbox, integrations, C2M closure) stays with the management host so each job
/// runs in one process only.
/// </summary>
public static class OperationsHosting
{
    public const string RunBackgroundWorkersKey = "Operations:RunBackgroundWorkers";

    private static readonly string[] ModuleAssemblyPrefixes = ["Workflow.", "Tasks.", "FormEngine.", "Auth."];

    /// <summary>Removes the hosted services the shared module registrations add, unless explicitly enabled.</summary>
    public static int RemoveModuleWorkers(IServiceCollection services, IConfiguration configuration)
    {
        if (configuration.GetValue(RunBackgroundWorkersKey, false)) return 0;
        var workers = services.Where(d => d.ServiceType == typeof(IHostedService) && IsModuleType(d.ImplementationType)).ToList();
        foreach (var worker in workers) services.Remove(worker);
        return workers.Count;
    }

    internal static bool IsModuleType(Type? type) =>
        type?.Assembly.GetName().Name is { } name && ModuleAssemblyPrefixes.Any(p => name.StartsWith(p, StringComparison.Ordinal));
}

/// <summary>
/// Exposes this host's own controllers plus exactly the reviewed shared controllers: sign-in from Auth.Api and the field
/// activity reads from Workflow.Api. They run in this process under this host's authentication, tenant and coverage
/// pipeline, so no request or credential is forwarded to another host. User, team and lookup administration and the
/// rest of the workflow API stay in the management application.
/// </summary>
public sealed class OperationsControllerFeatureProvider : ControllerFeatureProvider
{
    public static readonly IReadOnlySet<Type> SharedControllers = new HashSet<Type>
    {
        typeof(Auth.Api.Controllers.AuthController),
        typeof(Workflow.Api.Controllers.WorkflowActivityDetailsController),
    };

    /// <summary>The module assemblies added as application parts: those declaring a shared controller, nothing more.</summary>
    public static IEnumerable<Assembly> SharedAssemblies => SharedControllers.Select(type => type.Assembly).Distinct();

    protected override bool IsController(TypeInfo typeInfo) =>
        base.IsController(typeInfo)
        && (typeInfo.Assembly == typeof(OperationsControllerFeatureProvider).Assembly || SharedControllers.Contains(typeInfo.AsType()));
}
