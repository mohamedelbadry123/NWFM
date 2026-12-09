using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using Workflow.Domain.Entities;
namespace Workflow.Infrastructure.Persistence.Configurations;

public sealed class OperationsSavedViewConfiguration : IEntityTypeConfiguration<OperationsSavedView>
{
    public void Configure(EntityTypeBuilder<OperationsSavedView> b)
    {
        b.ToTable("operations_saved_views", "Workflow"); b.HasKey(x => x.Id);
        b.Property(x => x.Page).HasMaxLength(32).IsRequired();
        b.Property(x => x.NameEn).HasMaxLength(OperationsSavedView.NameMaxLength).IsRequired();
        b.Property(x => x.NameAr).HasMaxLength(OperationsSavedView.NameMaxLength);
        b.Property(x => x.FilterJson).HasMaxLength(OperationsSavedView.FilterMaxLength).IsRequired();
        b.HasIndex(x => new { x.OrganizationId, x.OwnerUserId, x.Page, x.SortOrder });
        b.HasIndex(x => new { x.OrganizationId, x.OwnerUserId, x.Page, x.NameEn }).IsUnique();
    }
}
