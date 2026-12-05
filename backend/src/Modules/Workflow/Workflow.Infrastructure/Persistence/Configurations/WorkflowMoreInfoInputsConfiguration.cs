using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using Workflow.Domain.Entities;

namespace Workflow.Infrastructure.Persistence.Configurations;

internal sealed class WorkflowMoreInfoInputsConfiguration : IEntityTypeConfiguration<WorkflowMoreInfoInputs>
{
    public void Configure(EntityTypeBuilder<WorkflowMoreInfoInputs> builder)
    {
        builder.ToTable("workflow_more_info_inputs", "Workflow");
        builder.HasKey(x => x.WorkflowInstanceId);
        builder.Property(x => x.WorkflowInstanceId).ValueGeneratedNever();
        builder.HasOne<WorkflowInstance>().WithOne().HasForeignKey<WorkflowMoreInfoInputs>(x => x.WorkflowInstanceId);
    }
}
