using System.Text.Json;
using Microsoft.EntityFrameworkCore.Storage.ValueConversion;
using NWFM.Shared.Integration.Workflow;
using Workflow.Application.Integrations;

namespace Workflow.Infrastructure.Persistence.Configurations;

internal sealed class BusinessStatusConverter() : ValueConverter<WorkflowLookupItem, string>(
    value => JsonSerializer.Serialize(value, IntegrationJson.Options),
    json => JsonSerializer.Deserialize<WorkflowLookupItem>(json, IntegrationJson.Options)!);
