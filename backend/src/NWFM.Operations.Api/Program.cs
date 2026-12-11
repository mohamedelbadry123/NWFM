using Auth.Infrastructure;
using FluentValidation;
using FormEngine.Infrastructure;
using MediatR;
using Microsoft.AspNetCore.Mvc.Controllers;
using Microsoft.OpenApi;
using NWFM.Operations.Api.Hosting;
using NWFM.Operations.Api.Services;
using NWFM.Shared.Abstractions;
using NWFM.Shared.Behaviors;
using NWFM.Shared.Integration.Workflow;
using NWFM.Shared.Options;
using Tasks.Infrastructure;
using Workflow.Infrastructure;
using AppContext = NWFM.Operations.Api.Services.ApplicationContext;

// The operations application: operators sign in, follow the instances of each published main
// workflow and work their tasks. It shares the tenant database and module services with the
// management API (NWFM.Api), which alone migrates, seeds and runs background processing.
var builder = WebApplication.CreateBuilder(args);
builder.Logging.AddJsonConsole(options => options.IncludeScopes = true);

var connectionString = builder.Configuration.GetConnectionString("DefaultConnection")!;
var databaseStartup = builder.Configuration.GetSection(DatabaseStartupOptions.SectionName)
    .Get<DatabaseStartupOptions>() ?? new();
if (databaseStartup.InitializeOnly)
    throw new InvalidOperationException("The operations host never initializes the database. Run initialization with NWFM.Api.");
TenantDatabaseBoundary.ValidateStartup(databaseStartup);
await TenantDatabaseBoundary.VerifyAsync(connectionString,
    builder.Configuration.GetValue<Guid>("Application:TenantId"), initializeOnly: false);

builder.Services.AddOptions<ApplicationOptions>().BindConfiguration("Application")
    .Validate(o => o.TenantId != Guid.Empty, "Tenant ID is required.").ValidateOnStart();

builder.Services.AddScoped<AppContext>();
builder.Services.AddScoped<ICurrentTenant>(sp => sp.GetRequiredService<AppContext>());
builder.Services.AddScoped<IWorkflowActorContext>(sp => sp.GetRequiredService<AppContext>());
builder.Services.AddHttpContextAccessor();
builder.Services.AddScoped<ICurrentUser, CurrentUser>();

builder.AddAuthInfrastructure(connectionString);
builder.Services.AddWorkflowInfrastructure(connectionString, builder.Configuration);
builder.AddFormEngineInfrastructure(connectionString);
builder.AddTasksInfrastructure(connectionString);
OperationsHosting.RemoveModuleWorkers(builder.Services, builder.Configuration);

// Task forms can carry media uploads.
builder.AddRequestBodyLimits();

builder.Services.AddMediatR(c =>
{
    c.RegisterServicesFromAssembly(typeof(Workflow.Application.AssemblyMarker).Assembly);
    c.RegisterServicesFromAssembly(typeof(Auth.Application.AssemblyMarker).Assembly);
    c.RegisterServicesFromAssembly(typeof(FormEngine.Application.AssemblyMarker).Assembly);
    c.RegisterServicesFromAssembly(typeof(Tasks.Application.AssemblyMarker).Assembly);
});
builder.Services.AddValidatorsFromAssembly(typeof(Workflow.Application.AssemblyMarker).Assembly);
builder.Services.AddValidatorsFromAssembly(typeof(Auth.Application.AssemblyMarker).Assembly);
builder.Services.AddValidatorsFromAssembly(typeof(FormEngine.Application.AssemblyMarker).Assembly);
builder.Services.AddValidatorsFromAssembly(typeof(Tasks.Application.AssemblyMarker).Assembly);
builder.Services.AddTransient(typeof(IPipelineBehavior<,>), typeof(AuthorizationBehavior<,>));
builder.Services.AddTransient(typeof(IPipelineBehavior<,>), typeof(ValidationBehavior<,>));

builder.Services.AddScoped<IWorkflowOutcomeHandler, StandaloneOutcomeHandler>();
builder.Services.AddScoped<TenantScopeFilter>();
builder.Services.AddOptions<TenantResourceOptions>().BindConfiguration("TenantResourceLimits")
    .Validate(o => o.RequestsPerMinute is > 0 and <= 100000
        && o.PrincipalRequestsPerMinute is > 0 and <= 10000
        && o.LoginRequestsPerMinute is > 0 and <= 100
        && o.ConcurrentRequests is > 0 and <= 128, "Tenant resource limits must be bounded and positive.")
    .ValidateOnStart();
builder.Services.AddSingleton<TenantResourceLimits>();
builder.Services.AddSingleton<TenantSecuritySignals>();

var corsOrigins = builder.Configuration.GetSection("CorsOrigins").Get<string[]>() ?? [];
builder.Services.AddCors(o => o.AddDefaultPolicy(p =>
    p.WithOrigins(corsOrigins).AllowAnyMethod().AllowAnyHeader().AllowCredentials().WithExposedHeaders("Content-Disposition")));

var mvc = builder.Services.AddControllers(o => { o.Filters.AddService<TenantScopeFilter>(); o.Filters.Add<FailureResultFilter>(); });
// Sign-in (Auth.Api) and the field activity reads (Workflow.Api); the feature provider admits only those controllers.
foreach (var assembly in OperationsControllerFeatureProvider.SharedAssemblies)
    mvc.AddApplicationPart(assembly);
mvc.ConfigureApplicationPartManager(parts =>
    {
        foreach (var provider in parts.FeatureProviders.OfType<ControllerFeatureProvider>().ToList())
            parts.FeatureProviders.Remove(provider);
        parts.FeatureProviders.Add(new OperationsControllerFeatureProvider());
    })
    .AddJsonOptions(o => o.JsonSerializerOptions.Converters.Add(new System.Text.Json.Serialization.JsonStringEnumConverter()));

builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen(c =>
{
    c.SwaggerDoc("v1", new OpenApiInfo { Title = "NWFM Operations", Version = "v1" });
    c.CustomSchemaIds(OpenApiSchemaId);
    c.AddSecurityDefinition("bearer", new OpenApiSecurityScheme
    {
        Type = SecuritySchemeType.Http,
        Scheme = "bearer",
        BearerFormat = "JWT",
        In = ParameterLocation.Header,
        Description = "Enter your JWT token"
    });
    c.AddSecurityRequirement(document => new OpenApiSecurityRequirement
    {
        [new OpenApiSecuritySchemeReference("bearer", document)] = new List<string>()
    });
});

builder.Services.AddProblemDetails();

var app = builder.Build();
_ = app.Services.GetRequiredService<NWFM.Shared.Storage.IFileStorage>();

app.UseExceptionHandler(handler => handler.Run(async http =>
{
    var error = http.Features.Get<Microsoft.AspNetCore.Diagnostics.IExceptionHandlerFeature>()?.Error;
    if (error is NWFM.Shared.Exceptions.WorkflowQueueCapacityException)
    {
        http.Response.StatusCode = 429;
        http.Response.Headers.RetryAfter = "60";
        await http.Response.WriteAsJsonAsync(new { code = "Tenant.QueueCapacity", message = "Queued work capacity is exhausted. Try again later." });
    }
    else if (error is ValidationException validation)
    {
        http.Response.StatusCode = 400;
        await http.Response.WriteAsJsonAsync(new { code = "Validation.Failed", message = string.Join(" ", validation.Errors.Select(e => e.ErrorMessage)) });
    }
    else if (error is UnauthorizedAccessException)
    {
        http.Response.StatusCode = 403;
        await http.Response.WriteAsJsonAsync(new { code = "Auth.Forbidden", message = error.Message ?? "Access denied." });
    }
    else
    {
        http.Response.StatusCode = 500;
        await http.Response.WriteAsJsonAsync(new { code = "Server.Error", message = "The request could not be completed. See the server log." });
    }
}));

app.UseSwagger();
app.UseSwaggerUI();
app.UseCors();
app.UseMiddleware<TenantRequestBudgetMiddleware>();
app.UseAuthentication();
app.UseMiddleware<TenantPrincipalBudgetMiddleware>();
app.UseMiddleware<RequestContextMiddleware>();
app.UseAuthorization();
app.MapControllers();

app.MapGet("/health", () => Results.Ok(new { status = "ok", application = "NWFM.Operations" }));

app.Run();

static string OpenApiSchemaId(Type type)
{
    if (!type.IsGenericType)
        return type.FullName!.Replace('+', '.');

    var name = $"{type.Namespace}.{type.Name.Split('`')[0]}".Replace('+', '.');
    return name + "Of" + string.Join("_", type.GetGenericArguments().Select(OpenApiSchemaId));
}
