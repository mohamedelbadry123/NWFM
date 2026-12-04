using System.Reflection;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.ApplicationParts;
using Microsoft.AspNetCore.Mvc.Controllers;
using Microsoft.AspNetCore.Mvc.Routing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using NWFM.Operations.Api.Hosting;

namespace NWFM.Tests.Security;

/// <summary>
/// The operations host exposes its own controllers plus the reviewed sign-in controller and nothing
/// else; every action is authorized unless it is a reviewed anonymous entry point.
/// </summary>
public sealed class OperationsEndpointBoundaryTests
{
    private static readonly HashSet<string> AnonymousActions =
    [
        "AppContextController.Get", "AuthController.Login", "AuthController.Refresh", "AuthController.SsoStatus",
        "AuthController.ExchangeSsoCode", "AuthController.TeamLogin", "AuthController.VerifyTeamOtp", "AuthController.ResendTeamOtp"
    ];

    [Fact]
    public void OnlyOperationsControllersAndSignInAreExposed()
    {
        Assert.Equal(
            new[] { "AppContextController", "AuthController", "OperationsDashboardController", "OperationsFormFilesController",
                "OperationsInstancesController", "OperationsLookupsController", "OperationsSavedViewsController", "OperationsTaskListController",
                "OperationsTasksController", "OperationsWorkflowsController" },
            ExposedControllers().Select(c => c.Name).Order());
    }

    [Fact]
    public void TheTaskViewsAreReadWithTheOperatorsBoundary()
    {
        var list = ExposedControllers().Single(c => c.Name == "OperationsTaskListController");
        Assert.Equal(OperationsPolicies.Operators, list.GetCustomAttribute<AuthorizeAttribute>()!.Policy);
        Assert.Equal("api/operations/tasks", list.GetCustomAttribute<RouteAttribute>()!.Template);

        var instances = ExposedControllers().Single(c => c.Name == "OperationsInstancesController");
        var tasks = instances.GetMethod("Tasks")!;
        Assert.Equal("{instanceId:guid}/tasks", tasks.GetCustomAttribute<HttpGetAttribute>()!.Template);
        Assert.Equal(OperationsPolicies.Operators, instances.GetCustomAttribute<AuthorizeAttribute>()!.Policy);
        Assert.Equal("counts", instances.GetMethod("Counts")!.GetCustomAttribute<HttpPostAttribute>()!.Template);
        Assert.Equal("counts", list.GetMethod("Counts")!.GetCustomAttribute<HttpPostAttribute>()!.Template);
    }

    [Fact]
    public void SavedViewsAreTheOperatorsOwnAndNeedNoExtraPermission()
    {
        var views = ExposedControllers().Single(c => c.Name == "OperationsSavedViewsController");
        Assert.Equal(OperationsPolicies.Operators, views.GetCustomAttribute<AuthorizeAttribute>()!.Policy);
        Assert.Equal("api/operations/views", views.GetCustomAttribute<RouteAttribute>()!.Template);
        Assert.All(views.GetMethods(BindingFlags.Instance | BindingFlags.Public | BindingFlags.DeclaredOnly),
            m => Assert.False(m.IsDefined(typeof(AllowAnonymousAttribute), true)));
    }

    [Fact]
    public void BulkTeamActionsNeedTheAssignTasksPermission()
    {
        var tasks = ExposedControllers().Single(c => c.Name == "OperationsTasksController");
        foreach (var (action, template) in new[] { ("EligibleTeamsFor", "eligible-teams"), ("AssignTeamBulk", "team/bulk"), ("ClearTeamBulk", "team/bulk-clear") })
        {
            var method = tasks.GetMethod(action)!;
            Assert.Equal(template, method.GetCustomAttribute<HttpPostAttribute>()!.Template);
            Assert.Equal(NWFM.Shared.Constants.NwfmPolicies.AssignTasks, method.GetCustomAttribute<AuthorizeAttribute>()!.Policy);
        }
    }

    [Fact]
    public void EveryActionDeclaresItsMethodAndAnAuthorizationBoundary()
    {
        var observedAnonymous = new HashSet<string>();
        foreach (var controller in ExposedControllers())
        {
            foreach (var method in controller.GetMethods(BindingFlags.Instance | BindingFlags.Public | BindingFlags.DeclaredOnly)
                         .Where(m => !m.IsSpecialName && !m.IsDefined(typeof(NonActionAttribute), true)))
            {
                var name = $"{controller.Name}.{method.Name}";
                Assert.True(method.GetCustomAttributes<HttpMethodAttribute>(true).Any(), $"{name} must declare its HTTP method.");
                if (controller.IsDefined(typeof(AllowAnonymousAttribute), true) || method.IsDefined(typeof(AllowAnonymousAttribute), true))
                {
                    Assert.Contains(name, AnonymousActions);
                    observedAnonymous.Add(name);
                    continue;
                }
                Assert.True(controller.GetCustomAttributes<AuthorizeAttribute>(true).Any() || method.GetCustomAttributes<AuthorizeAttribute>(true).Any(),
                    $"{name} has no authenticated authorization boundary.");
            }
        }
        Assert.Equal(AnonymousActions.Order(), observedAnonymous.Order());
    }

    [Fact]
    public void OperationsRoutesStayUnderTheOperationsPrefix()
    {
        foreach (var controller in ExposedControllers().Where(c => c.Name.StartsWith("Operations", StringComparison.Ordinal)))
            Assert.StartsWith("api/operations/", controller.GetCustomAttribute<RouteAttribute>()!.Template);
    }

    [Fact]
    public void ModuleWorkersAreRemovedUnlessExplicitlyEnabled()
    {
        static ServiceCollection Services()
        {
            var services = new ServiceCollection();
            services.AddHostedService<global::Workflow.Infrastructure.Background.WorkflowTimerHostedService>();
            services.AddHostedService<HostWorker>();
            return services;
        }
        var disabled = Services();
        Assert.Equal(1, OperationsHosting.RemoveModuleWorkers(disabled, new ConfigurationBuilder().Build()));
        Assert.Equal(typeof(HostWorker), Assert.Single(disabled, d => d.ServiceType == typeof(IHostedService)).ImplementationType);

        var enabled = Services();
        var configuration = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { [OperationsHosting.RunBackgroundWorkersKey] = "true" }).Build();
        Assert.Equal(0, OperationsHosting.RemoveModuleWorkers(enabled, configuration));
        Assert.Equal(2, enabled.Count(d => d.ServiceType == typeof(IHostedService)));
    }

    private static Type[] ExposedControllers()
    {
        var parts = new ApplicationPartManager();
        parts.ApplicationParts.Add(new AssemblyPart(typeof(OperationsHosting).Assembly));
        parts.ApplicationParts.Add(new AssemblyPart(typeof(Auth.Api.Controllers.AuthController).Assembly));
        parts.FeatureProviders.Add(new OperationsControllerFeatureProvider());
        var feature = new ControllerFeature();
        parts.PopulateFeature(feature);
        return feature.Controllers.Select(c => c.AsType()).ToArray();
    }

    private sealed class HostWorker : BackgroundService
    {
        protected override Task ExecuteAsync(CancellationToken stoppingToken) => Task.CompletedTask;
    }
}
