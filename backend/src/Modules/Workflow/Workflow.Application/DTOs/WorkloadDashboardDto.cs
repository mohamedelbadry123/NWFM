namespace Workflow.Application.DTOs;

public sealed record WorkloadDashboardDto(
    WorkloadTotalsDto Totals);

public sealed record WorkloadTotalsDto(
    int Open,
    int Overdue,
    int CompletedToday);
