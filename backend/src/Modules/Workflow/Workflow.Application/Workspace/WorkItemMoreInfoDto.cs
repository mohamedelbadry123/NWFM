using System.Text.Json;
using NWFM.Shared.Results;

namespace Workflow.Application.Workspace;

public sealed record WorkItemMoreInfoDto(string State, DateTime? CapturedAt, IReadOnlyList<WorkItemMoreInfoSectionDto> Sections);
public sealed record WorkItemMoreInfoSectionDto(string Id, string TitleEn, string TitleAr, IReadOnlyList<WorkItemMoreInfoFieldDto> Fields);
public sealed record WorkItemMoreInfoFieldDto(string Id, string LabelEn, string LabelAr, string State, JsonElement? Value, MoreInfoPlacement? Placement = null);
public sealed record TaskTypeMoreInfoDto(Guid TaskTypeId, Guid TaskTypeExecutionId, string TaskTypeName, string State,
    IReadOnlyList<WorkItemMoreInfoSectionDto> Sections, string TaskTypeNodeKey, string ExecutionStatus, DateTime StartedAt, DateTime? EndedAt);

public interface IWorkItemMoreInfo
{
    Task<Result<WorkItemMoreInfoDto>> ReadAsync(Guid organizationId, Guid itemId, Guid actor, CancellationToken ct);
    Task<Result<TaskTypeMoreInfoDto>> ReadTaskTypeAsync(Guid organizationId, Guid instanceId, Guid executionId, Guid actor, CancellationToken ct);
    Task<Result<IReadOnlyList<TaskTypeMoreInfoDto>>> ReadInstanceTaskTypesAsync(Guid organizationId, Guid instanceId, Guid actor, CancellationToken ct);
    Task<Result<TaskTypeMoreInfoDto>> ReadTaskTypeForWorkItemAsync(Guid organizationId, Guid itemId, Guid actor, CancellationToken ct);
}
