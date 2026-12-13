using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Workflow.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class RemoveAssignmentGroups : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Group assignment is gone: remove the rows that can no longer be read as an enum value.
            migrationBuilder.Sql("DELETE FROM [Workflow].[work_item_candidates] WHERE [CandidateType] = N'Group'");
            migrationBuilder.Sql("DELETE FROM [Workflow].[workflow_activity_assignment_rules] WHERE [AssigneeType] = N'AssignmentGroup'");

            migrationBuilder.DropTable(
                name: "workflow_binding_assignment_mappings",
                schema: "Workflow");

            migrationBuilder.DropTable(
                name: "workflow_group_members",
                schema: "Workflow");

            migrationBuilder.DropTable(
                name: "workflow_assignment_groups",
                schema: "Workflow");

            migrationBuilder.DropIndex(
                name: "IX_workflow_requests_OrganizationId_CurrentAssignedGroupId_Status",
                schema: "Workflow",
                table: "workflow_requests");

            migrationBuilder.DropIndex(
                name: "IX_work_items_OrganizationId_AssignmentGroupId_Status",
                schema: "Workflow",
                table: "work_items");

            migrationBuilder.DropColumn(
                name: "CurrentAssignedGroupId",
                schema: "Workflow",
                table: "workflow_requests");

            migrationBuilder.DropColumn(
                name: "OriginalAssignedGroupId",
                schema: "Workflow",
                table: "workflow_requests");

            migrationBuilder.DropColumn(
                name: "DefaultAssignmentGroupId",
                schema: "Workflow",
                table: "workflow_departments");

            migrationBuilder.DropColumn(
                name: "AssignmentGroupId",
                schema: "Workflow",
                table: "work_items");

            migrationBuilder.CreateIndex(
                name: "IX_work_items_OrganizationId_Status",
                schema: "Workflow",
                table: "work_items",
                columns: new[] { "OrganizationId", "Status" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_work_items_OrganizationId_Status",
                schema: "Workflow",
                table: "work_items");

            migrationBuilder.AddColumn<Guid>(
                name: "CurrentAssignedGroupId",
                schema: "Workflow",
                table: "workflow_requests",
                type: "uniqueidentifier",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "OriginalAssignedGroupId",
                schema: "Workflow",
                table: "workflow_requests",
                type: "uniqueidentifier",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "DefaultAssignmentGroupId",
                schema: "Workflow",
                table: "workflow_departments",
                type: "uniqueidentifier",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "AssignmentGroupId",
                schema: "Workflow",
                table: "work_items",
                type: "uniqueidentifier",
                nullable: false,
                defaultValue: new Guid("00000000-0000-0000-0000-000000000000"));

            migrationBuilder.CreateTable(
                name: "workflow_assignment_groups",
                schema: "Workflow",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    AssignmentStrategy = table.Column<string>(type: "nvarchar(30)", maxLength: 30, nullable: false),
                    Code = table.Column<string>(type: "nvarchar(50)", maxLength: 50, nullable: false),
                    CreatedAt = table.Column<DateTime>(type: "datetime2", nullable: false),
                    IsActive = table.Column<bool>(type: "bit", nullable: false),
                    Name = table.Column<string>(type: "nvarchar(200)", maxLength: 200, nullable: false),
                    NameAr = table.Column<string>(type: "nvarchar(200)", maxLength: 200, nullable: true),
                    OrganizationId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    RowVersion = table.Column<byte[]>(type: "rowversion", rowVersion: true, nullable: false),
                    UpdatedAt = table.Column<DateTime>(type: "datetime2", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_workflow_assignment_groups", x => x.Id);
                });

            migrationBuilder.CreateTable(
                name: "workflow_binding_assignment_mappings",
                schema: "Workflow",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    AssignmentGroupId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    AssignmentKey = table.Column<string>(type: "nvarchar(100)", maxLength: 100, nullable: false),
                    CreatedAt = table.Column<DateTime>(type: "datetime2", nullable: false),
                    IsActive = table.Column<bool>(type: "bit", nullable: false),
                    OrganizationId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    RowVersion = table.Column<byte[]>(type: "rowversion", rowVersion: true, nullable: false),
                    UpdatedAt = table.Column<DateTime>(type: "datetime2", nullable: false),
                    WorkflowBindingId = table.Column<Guid>(type: "uniqueidentifier", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_workflow_binding_assignment_mappings", x => x.Id);
                });

            migrationBuilder.CreateTable(
                name: "workflow_group_members",
                schema: "Workflow",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    AssignmentGroupId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    ParticipantId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    CanClaim = table.Column<bool>(type: "bit", nullable: false),
                    CreatedAt = table.Column<DateTime>(type: "datetime2", nullable: false),
                    IsPrimary = table.Column<bool>(type: "bit", nullable: false),
                    UpdatedAt = table.Column<DateTime>(type: "datetime2", nullable: false),
                    ValidFrom = table.Column<DateTime>(type: "datetime2", nullable: true),
                    ValidTo = table.Column<DateTime>(type: "datetime2", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_workflow_group_members", x => x.Id);
                    table.ForeignKey(
                        name: "FK_workflow_group_members_workflow_assignment_groups_AssignmentGroupId",
                        column: x => x.AssignmentGroupId,
                        principalSchema: "Workflow",
                        principalTable: "workflow_assignment_groups",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_workflow_group_members_workflow_participants_ParticipantId",
                        column: x => x.ParticipantId,
                        principalSchema: "Workflow",
                        principalTable: "workflow_participants",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_workflow_requests_OrganizationId_CurrentAssignedGroupId_Status",
                schema: "Workflow",
                table: "workflow_requests",
                columns: new[] { "OrganizationId", "CurrentAssignedGroupId", "Status" });

            migrationBuilder.CreateIndex(
                name: "IX_work_items_OrganizationId_AssignmentGroupId_Status",
                schema: "Workflow",
                table: "work_items",
                columns: new[] { "OrganizationId", "AssignmentGroupId", "Status" });

            migrationBuilder.CreateIndex(
                name: "IX_workflow_assignment_groups_OrganizationId",
                schema: "Workflow",
                table: "workflow_assignment_groups",
                column: "OrganizationId");

            migrationBuilder.CreateIndex(
                name: "IX_workflow_assignment_groups_OrganizationId_Code",
                schema: "Workflow",
                table: "workflow_assignment_groups",
                columns: new[] { "OrganizationId", "Code" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_workflow_binding_assignment_mappings_OrganizationId",
                schema: "Workflow",
                table: "workflow_binding_assignment_mappings",
                column: "OrganizationId");

            migrationBuilder.CreateIndex(
                name: "IX_workflow_binding_assignment_mappings_OrganizationId_WorkflowBindingId_AssignmentKey",
                schema: "Workflow",
                table: "workflow_binding_assignment_mappings",
                columns: new[] { "OrganizationId", "WorkflowBindingId", "AssignmentKey" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_workflow_binding_assignment_mappings_WorkflowBindingId",
                schema: "Workflow",
                table: "workflow_binding_assignment_mappings",
                column: "WorkflowBindingId");

            migrationBuilder.CreateIndex(
                name: "IX_workflow_group_members_AssignmentGroupId_ParticipantId",
                schema: "Workflow",
                table: "workflow_group_members",
                columns: new[] { "AssignmentGroupId", "ParticipantId" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_workflow_group_members_ParticipantId",
                schema: "Workflow",
                table: "workflow_group_members",
                column: "ParticipantId");
        }
    }
}
