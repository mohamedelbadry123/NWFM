namespace Workflow.Infrastructure;

using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Workflow.Application.Abstractions;
using Workflow.Application.Integrations;
using Workflow.Application.Settings;
using Workflow.Domain.Repositories;
using Workflow.Infrastructure.Background;
using Workflow.Infrastructure.Persistence;
using Workflow.Infrastructure.Persistence.Repositories;
using Workflow.Infrastructure.Services;

public static class DependencyInjection
{
    public static IServiceCollection AddWorkflowInfrastructure(
        this IServiceCollection services,
        string connectionString,
        IConfiguration configuration)
    {
        services.AddOptions<WorkflowSettings>()
            .Bind(configuration.GetSection(WorkflowSettings.SectionName))
            .Validate(o => o.MaxPendingPerQueue is >= 1 and <= 100000,
                "Workflow queue capacity must be between 1 and 100000.")
            .ValidateOnStart();

        services.AddDbContext<WorkflowDbContext>(options =>
            options.UseSqlServer(
                connectionString,
                sql => sql.MigrationsHistoryTable("__EFMigrationsHistory", "Workflow")));

        services.AddScoped<IWorkflowFeatureGate, WorkflowFeatureGate>();
        services.AddScoped<Workflow.Application.Mapping.IDesignerMappingCatalog, DesignerMappingCatalog>();
        services.AddScoped<MappingSourceResolver>();
        services.AddScoped<WorkItemMoreInfo>();
        services.AddScoped<Workflow.Application.Workspace.IWorkItemMoreInfo>(sp => sp.GetRequiredService<WorkItemMoreInfo>());
        services.AddScoped<Workflow.Application.Mapping.IMappingSourceResolver>(sp => sp.GetRequiredService<MappingSourceResolver>());
        services.AddScoped<WorkflowMappingRuntime>();
        services.AddScoped<MappingPublicationValidator>();
        services.AddScoped<Workflow.Application.Mapping.IStepMappingRuntime>(sp => sp.GetRequiredService<WorkflowMappingRuntime>());
        services.AddScoped<Workflow.Application.Mapping.IMappingInvocations>(sp => sp.GetRequiredService<WorkflowMappingRuntime>());
        services.AddScoped<NWFM.Shared.Integration.Forms.IFormSubmissionGuard, WorkflowFormSubmissionGuard>();
        services.TryAddScoped<NWFM.Shared.Integration.Forms.TrustedFormSubmissionActor>();
        services.AddScoped<Workflow.Application.Routing.IWorkflowRouting, WorkflowRoutingService>();
        services.AddScoped<Workflow.Application.Abstractions.IWorkflowDraftLock, WorkflowDraftLock>();
        services.AddScoped<Workflow.Application.Workspace.IWorkspaceSla, WorkspaceSla>();
        services.AddScoped<Workflow.Application.Workspace.IWorkspaceActivityForms, Workflow.Application.Workspace.WorkspaceActivityForms>();
        services.AddScoped<Workflow.Application.Workspace.IWorkflowWorkspacePublisher, WorkflowWorkspacePublisher>();
        services.AddTransient(typeof(MediatR.IPipelineBehavior<,>), typeof(WorkflowRuntimeCommandLock<,>));
        services.AddScoped<IWorkflowParticipantRepository, WorkflowParticipantRepository>();
        services.AddScoped<IWorkflowAssignmentGroupRepository, WorkflowAssignmentGroupRepository>();
        services.AddScoped<IWorkflowDepartmentRepository, WorkflowDepartmentRepository>();
        services.AddScoped<IWorkflowDefinitionRepository, WorkflowDefinitionRepository>();
        services.AddScoped<IWorkflowVersionRepository, WorkflowVersionRepository>();
        services.AddScoped<IWorkflowBindingRepository, WorkflowBindingRepository>();
        services.AddScoped<IWorkflowBindingAssignmentMappingRepository, WorkflowBindingAssignmentMappingRepository>();
        services.AddScoped<IWorkflowXmlCompiler, WorkflowXmlCompiler>();

        // Runtime repositories
        services.AddScoped<IWorkflowInstanceRepository, WorkflowInstanceRepository>();
        services.AddScoped<IActivityInstanceRepository, ActivityInstanceRepository>();
        services.AddScoped<IWorkItemRepository, WorkItemRepository>();
        services.AddScoped<IWorkItemCandidateRepository, WorkItemCandidateRepository>();
        services.AddScoped<IWorkflowVariableRepository, WorkflowVariableRepository>();
        services.AddScoped<IWorkflowEventRepository, WorkflowEventRepository>();
        services.AddScoped<ITransitionInstanceRepository, TransitionInstanceRepository>();

        // Advanced domain repositories
        services.AddScoped<IWorkflowTimerRepository, WorkflowTimerRepository>();
        services.AddScoped<IWorkflowIncidentRepository, WorkflowIncidentRepository>();
        services.AddScoped<IBusinessCalendarRepository, BusinessCalendarRepository>();
        services.AddScoped<ISlaPolicyRepository, SlaPolicyRepository>();
        services.AddScoped<IWorkflowExecutionTokenRepository, WorkflowExecutionTokenRepository>();
        services.AddScoped<IWorkflowIntegrationOutboxRepository, WorkflowIntegrationOutboxRepository>();
        services.AddScoped<IWorkflowIntegrationInboxRepository, WorkflowIntegrationInboxRepository>();
        services.AddScoped<IWorkflowNotificationLogRepository, WorkflowNotificationLogRepository>();
        services.AddScoped<IWorkflowRequestRepository, WorkflowRequestRepository>();
        services.AddScoped<IWorkflowRequestProjector, WorkflowRequestProjector>();
        services.AddScoped<IWorkItemDtoAssembler, Workflow.Application.Mapping.WorkItemDtoAssembler>();
        services.AddScoped<IWorkflowHistoryBuilder, Workflow.Application.Helpers.WorkflowHistoryBuilder>();

        // Runtime engine services
        services.AddScoped<IWorkflowEventAppender, WorkflowEventAppender>();
        services.AddScoped<IWorkflowTransitionEvaluator, WorkflowTransitionEvaluator>();
        services.AddScoped<IWorkflowVersionResolver, WorkflowVersionResolver>();
        services.AddScoped<IWorkflowBindingResolver, WorkflowBindingResolver>();
        services.AddScoped<IWorkflowAssignmentResolver, WorkflowAssignmentResolver>();
        services.AddScoped<IWorkflowCandidateFactory, WorkflowCandidateFactory>();
        services.AddScoped<IWorkflowRoleAssignments, WorkflowRoleAssignments>();
        services.AddScoped<IWorkflowInboxWriter, WorkflowInboxWriter>();
        services.AddScoped<WorkflowRuntimeEngine>();
        services.AddScoped<IWorkflowRuntimeEngine, SerializedWorkflowRuntimeEngine>();
        services.AddDataProtection();
        services.AddScoped<WorkflowIntegrations>();
        services.AddScoped<IWorkflowIntegrations>(sp => sp.GetRequiredService<WorkflowIntegrations>());
        services.AddScoped<IWorkflowIntegrationRuntime>(sp => sp.GetRequiredService<WorkflowIntegrations>());
        services.AddScoped<WorkflowIntegrationTransport>();
        services.AddScoped<WorkflowIntegrationProcessor>();
        services.AddScoped<WorkflowActivityEvents>();
        services.AddScoped<WorkflowWorkspaceProcessor>();
        services.AddScoped<Workflow.Application.Workspace.IWorkflowWorkspace, WorkflowWorkspace>();
        services.AddScoped<Workflow.Application.Workspace.IWorkflowOperationsBoard, WorkflowOperationsBoard>();
        services.AddScoped<Workflow.Application.Workspace.IWorkflowActivityDetails, WorkflowActivityDetails>();
        services.AddScoped<Workflow.Application.Workspace.IOperationsSavedViews, OperationsSavedViews>();
        services.AddScoped<Workflow.Application.Workspace.IWorkflowGroupDirectory, WorkflowGroupDirectory>();
        services.AddScoped<NWFM.Shared.Integration.Workflow.IWorkflowActionProvider, HttpWorkflowActionProvider>();
        services.AddScoped<NWFM.Shared.Integration.Workflow.IWorkflowActionProvider, WorkflowVariableActionProvider>();
        services.AddScoped<NWFM.Shared.Integration.Workflow.IWorkflowTriggerService, WorkflowTriggerService>();

        // Advanced engine scaffolding
        services.AddScoped<NWFM.Shared.Integration.Workflow.IWorkflowActionRegistry, WorkflowActionRegistry>();
        services.AddScoped<IBusinessCalendarService, BusinessCalendarService>();
        services.AddScoped<IWorkflowTimerService, WorkflowTimerService>();
        services.AddScoped<IWorkflowIncidentService, WorkflowIncidentService>();
        services.AddScoped<IWorkflowOutcomeDispatcher, WorkflowOutcomeDispatcher>();
        services.AddScoped<NWFM.Shared.Integration.Workflow.IWorkflowOutcomePublisher, OutboxWorkflowOutcomePublisher>();
        services.AddScoped<IWorkflowSmtpEmailSender, WorkflowSmtpEmailSender>();
        services.AddScoped<NWFM.Shared.Integration.Workflow.IWorkflowNotificationPublisher, AuditingWorkflowNotificationPublisher>();
        // NullWorkflowNotificationPublisher retained for tests that opt in explicitly.

        services.AddHostedService<WorkflowTimerHostedService>();
        services.AddHostedService<WorkflowOutboxHostedService>();
        services.AddHostedService<WorkflowInboxHostedService>();
        services.AddHostedService<WorkflowIntegrationHostedService>();
        return services;
    }
}
