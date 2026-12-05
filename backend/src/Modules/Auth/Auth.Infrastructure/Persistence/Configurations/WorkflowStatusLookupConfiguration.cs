using Auth.Domain.Entities.Lookups;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace Auth.Infrastructure.Persistence.Configurations;

public sealed class WorkflowStatusLookupConfiguration : IEntityTypeConfiguration<WorkflowStatusLookup>
{
    internal const string CategoryCodeIndex = "IX_LKP_WORKFLOW_STATUS_Organization_Category_Code";

    public void Configure(EntityTypeBuilder<WorkflowStatusLookup> builder)
    {
        builder.ToTable("LKP_WORKFLOW_STATUS");
        builder.HasKey(x => x.Id);
        builder.Property(x => x.Category).HasMaxLength(20).IsRequired();
        builder.Property(x => x.Code).HasMaxLength(50).IsRequired();
        builder.Property(x => x.NameEn).HasMaxLength(200).IsRequired();
        builder.Property(x => x.NameAr).HasMaxLength(200).IsRequired();
        builder.HasIndex(x => new { x.OrganizationId, x.Category, x.Code }).IsUnique().HasDatabaseName(CategoryCodeIndex);
    }
}
