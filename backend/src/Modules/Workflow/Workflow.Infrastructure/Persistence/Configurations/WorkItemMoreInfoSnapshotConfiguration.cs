using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using Workflow.Domain.Entities;

namespace Workflow.Infrastructure.Persistence.Configurations;

internal sealed class WorkItemMoreInfoSnapshotConfiguration : IEntityTypeConfiguration<WorkItemMoreInfoSnapshot>
{
    public void Configure(EntityTypeBuilder<WorkItemMoreInfoSnapshot> builder)
    {
        builder.ToTable("work_item_more_info", "Workflow");
        builder.HasKey(x => x.ActivityInstanceId);
        builder.Property(x => x.ActivityInstanceId).ValueGeneratedNever();
        builder.HasOne<WorkItem>().WithOne().HasForeignKey<WorkItemMoreInfoSnapshot>(x => x.WorkItemId);
    }
}
