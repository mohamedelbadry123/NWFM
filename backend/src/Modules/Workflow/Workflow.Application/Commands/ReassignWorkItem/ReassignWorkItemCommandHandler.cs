namespace Workflow.Application.Commands.ReassignWorkItem;

using MediatR;
using NWFM.Shared.Results;
using Workflow.Application.Abstractions;
using Workflow.Application.Commands.ClaimWorkItem;
using Workflow.Application.Constants;
using Workflow.Application.DTOs;
using Workflow.Domain.Entities;
using Workflow.Domain.Enums;
using Workflow.Domain.Repositories;

public sealed class ReassignWorkItemCommandHandler
    : IRequestHandler<ReassignWorkItemCommand, Result<WorkItemDto>>
{
    private readonly IWorkflowFeatureGate _gate;
    private readonly IWorkItemRepository _workItemRepo;
    private readonly IWorkflowRoleAssignments? _roles;
    private readonly IWorkItemCandidateRepository _candidateRepo;
    private readonly IWorkflowEventAppender _events;
    private readonly IWorkflowRequestProjector _projector;

    public ReassignWorkItemCommandHandler(
        IWorkflowFeatureGate gate,
        IWorkItemRepository workItemRepo,
        IWorkItemCandidateRepository candidateRepo,
        IWorkflowEventAppender events,
        IWorkflowRequestProjector projector,
        IWorkflowRoleAssignments? roles = null)
    {
        _gate = gate;
        _workItemRepo = workItemRepo;
        _candidateRepo = candidateRepo;
        _events = events;
        _projector = projector;
        _roles = roles;
    }

    public async Task<Result<WorkItemDto>> Handle(
        ReassignWorkItemCommand request, CancellationToken cancellationToken)
    {
        var gateResult = _gate.EnsureEnabled();
        if (gateResult.IsFailure) return Result.Failure<WorkItemDto>(gateResult.Error);

        var item = await _workItemRepo.GetByIdAsync(request.WorkItemId, cancellationToken);
        if (item is null || item.OrganizationId != request.OrganizationId)
            return Result.Failure<WorkItemDto>(WorkflowErrors.WorkItem.NotFound);

        if (item.Status is WorkItemStatus.Completed or WorkItemStatus.Cancelled)
            return Result.Failure<WorkItemDto>(WorkflowErrors.WorkItem.AlreadyCompleted);

        var roleIds = request.NewRoleIds.Where(r => r != Guid.Empty).Distinct().ToList();
        if (roleIds.Count == 0 || _roles is null)
            return Result.Failure<WorkItemDto>(WorkflowErrors.WorkItem.RedirectTargetRequired);

        var now = DateTime.UtcNow;
        IReadOnlyList<WorkItemCandidate> candidates;
        try { candidates = await _roles.CreateCandidatesAsync(request.OrganizationId, item.Id, roleIds, now, cancellationToken); }
        catch (InvalidOperationException ex) { return Result.Failure<WorkItemDto>(new Error("Workflow.Assignment.Roles", ex.Message)); }

        await _candidateRepo.RemoveForWorkItemAsync(item.Id, cancellationToken);
        item.Reassign(now);
        await _workItemRepo.SaveChangesAsync(cancellationToken);
        await _candidateRepo.AddRangeAsync(candidates, cancellationToken);

        await _events.AppendAsync(
            request.OrganizationId, item.WorkflowInstanceId,
            WorkflowEventType.WorkItemReassigned, now,
            actorUserId: request.ActorUserId,
            payloadJson: $"{{\"workItemId\":\"{item.Id}\",\"newRoleIds\":\"{string.Join(',', roleIds)}\"}}",
            cancellationToken: cancellationToken);
        await _projector.SyncAssignmentAsync(
            item.WorkflowInstanceId, request.OrganizationId, null, now, cancellationToken);

        return Result.Success(ClaimWorkItemCommandHandler.MapToDto(item));
    }
}
