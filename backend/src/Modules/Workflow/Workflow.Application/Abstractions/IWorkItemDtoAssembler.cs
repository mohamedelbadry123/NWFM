namespace Workflow.Application.Abstractions;

using Workflow.Application.DTOs;
using Workflow.Domain.Entities;

public interface IWorkItemDtoAssembler
{
    Task<WorkItemDto> ToDtoAsync(WorkItem item, bool includeOutcomes, CancellationToken cancellationToken = default);

    /// <summary>
    /// As <see cref="ToDtoAsync(WorkItem, bool, CancellationToken)"/>; with <paramref name="includeFormPreviews"/> (the
    /// Operations activity and task detail reads only) also every form step bound to the task's node as a blank schema in
    /// <see cref="WorkItemDto.FormPreviews"/>. Other callers never ask, so they pay no extra form lookups.
    /// </summary>
    Task<WorkItemDto> ToDtoAsync(WorkItem item, bool includeOutcomes, bool includeFormPreviews, CancellationToken cancellationToken = default)
        => ToDtoAsync(item, includeOutcomes, cancellationToken);
    Task<IReadOnlyList<WorkItemDto>> ToDtoListAsync(IReadOnlyList<WorkItem> items, CancellationToken cancellationToken = default);
}
