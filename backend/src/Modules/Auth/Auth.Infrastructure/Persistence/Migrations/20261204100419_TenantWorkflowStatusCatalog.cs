using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Auth.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class TenantWorkflowStatusCatalog : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_LKP_WORKFLOW_STATUS_Category_Code",
                schema: "Auth",
                table: "LKP_WORKFLOW_STATUS");

            migrationBuilder.AddColumn<Guid>(
                name: "OrganizationId",
                schema: "Auth",
                table: "LKP_WORKFLOW_STATUS",
                type: "uniqueidentifier",
                nullable: true);

            migrationBuilder.Sql("""
                IF OBJECT_ID(N'Tenancy.DeploymentBoundary', N'U') IS NOT NULL
                    UPDATE Auth.LKP_WORKFLOW_STATUS
                    SET OrganizationId = (SELECT TenantId FROM Tenancy.DeploymentBoundary WHERE SingletonId = 1);
                IF EXISTS (SELECT 1 FROM Auth.LKP_WORKFLOW_STATUS WHERE OrganizationId IS NULL)
                    THROW 51119, 'Cannot assign existing workflow statuses without the deployment tenant binding.', 1;
                """);
            migrationBuilder.AlterColumn<Guid>(name: "OrganizationId", schema: "Auth", table: "LKP_WORKFLOW_STATUS",
                type: "uniqueidentifier", nullable: false, oldClrType: typeof(Guid), oldType: "uniqueidentifier", oldNullable: true);

            migrationBuilder.CreateIndex(
                name: "IX_LKP_WORKFLOW_STATUS_Organization_Category_Code",
                schema: "Auth",
                table: "LKP_WORKFLOW_STATUS",
                columns: new[] { "OrganizationId", "Category", "Code" },
                unique: true);
            migrationBuilder.Sql(SeedBoundTenant);
        }

        internal const string SeedBoundTenant = """
            IF OBJECT_ID(N'Tenancy.DeploymentBoundary', N'U') IS NOT NULL
            BEGIN
                DECLARE @tenant uniqueidentifier = (SELECT TenantId FROM Tenancy.DeploymentBoundary WHERE SingletonId = 1);
                IF @tenant IS NULL THROW 51119, 'Missing deployment tenant binding.', 1;
                INSERT INTO Auth.LKP_WORKFLOW_STATUS (Id, OrganizationId, Category, Code, NameEn, NameAr, IsActive, CreatedAt, UpdatedAt)
                SELECT NEWID(), @tenant, s.Category, s.Code, s.NameEn, s.NameAr, 1, SYSUTCDATETIME(), SYSUTCDATETIME()
                FROM (VALUES
                    (N'ActivityStatus', N'NEW', N'New', N'جديد'),
                    (N'ActivityStatus', N'IN_PROGRESS', N'In Progress', N'قيد التنفيذ'),
                    (N'ActivityStatus', N'AWAITING_REVIEW', N'Awaiting Review', N'بانتظار المراجعة'),
                    (N'ActivityStatus', N'CORRECTION_REQUIRED', N'Correction Required', N'يتطلب تصحيحًا'),
                    (N'ActivityStatus', N'COMPLETED', N'Completed', N'مكتمل'),
                    (N'TaskTypeStatus', N'PENDING', N'Pending', N'قيد الانتظار'),
                    (N'TaskTypeStatus', N'IN_PROGRESS', N'In Progress', N'قيد التنفيذ'),
                    (N'TaskTypeStatus', N'BLOCKED', N'Blocked', N'متعطل'),
                    (N'TaskTypeStatus', N'COMPLETED', N'Completed', N'مكتمل'),
                    (N'StepStatus', N'READY', N'Ready', N'جاهز'),
                    (N'StepStatus', N'IN_PROGRESS', N'In Progress', N'قيد التنفيذ'),
                    (N'StepStatus', N'BLOCKED', N'Blocked', N'متعطل'),
                    (N'StepStatus', N'COMPLETED', N'Completed', N'مكتمل')
                ) s(Category, Code, NameEn, NameAr)
                WHERE NOT EXISTS (SELECT 1 FROM Auth.LKP_WORKFLOW_STATUS existing WITH (UPDLOCK, HOLDLOCK)
                    WHERE existing.OrganizationId = @tenant AND existing.Category = s.Category AND existing.Code = s.Code);
            END
            """;

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_LKP_WORKFLOW_STATUS_Organization_Category_Code",
                schema: "Auth",
                table: "LKP_WORKFLOW_STATUS");

            migrationBuilder.DropColumn(
                name: "OrganizationId",
                schema: "Auth",
                table: "LKP_WORKFLOW_STATUS");

            migrationBuilder.CreateIndex(
                name: "IX_LKP_WORKFLOW_STATUS_Category_Code",
                schema: "Auth",
                table: "LKP_WORKFLOW_STATUS",
                columns: new[] { "Category", "Code" },
                unique: true);
        }
    }
}
