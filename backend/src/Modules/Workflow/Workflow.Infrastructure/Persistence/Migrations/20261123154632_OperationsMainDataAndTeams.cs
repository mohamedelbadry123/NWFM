using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Workflow.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class OperationsMainDataAndTeams : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "Address",
                schema: "Workflow",
                table: "workflow_instances",
                type: "nvarchar(250)",
                maxLength: 250,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "DepartmentCode",
                schema: "Workflow",
                table: "workflow_instances",
                type: "nvarchar(50)",
                maxLength: 50,
                nullable: true);

            migrationBuilder.AddColumn<DateTime>(
                name: "DueAt",
                schema: "Workflow",
                table: "workflow_instances",
                type: "datetime2",
                nullable: true);

            migrationBuilder.AddColumn<decimal>(
                name: "Latitude",
                schema: "Workflow",
                table: "workflow_instances",
                type: "decimal(9,6)",
                precision: 9,
                scale: 6,
                nullable: true);

            migrationBuilder.AddColumn<decimal>(
                name: "Longitude",
                schema: "Workflow",
                table: "workflow_instances",
                type: "decimal(9,6)",
                precision: 9,
                scale: 6,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "Notes",
                schema: "Workflow",
                table: "workflow_instances",
                type: "nvarchar(1000)",
                maxLength: 1000,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "Priority",
                schema: "Workflow",
                table: "workflow_instances",
                type: "nvarchar(10)",
                maxLength: 10,
                nullable: false,
                defaultValue: "NORMAL");

            migrationBuilder.AddColumn<Guid>(
                name: "AssignedTeamId",
                schema: "Workflow",
                table: "work_items",
                type: "uniqueidentifier",
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "IX_work_items_OrganizationId_AssignedTeamId_Status",
                schema: "Workflow",
                table: "work_items",
                columns: new[] { "OrganizationId", "AssignedTeamId", "Status" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_work_items_OrganizationId_AssignedTeamId_Status",
                schema: "Workflow",
                table: "work_items");

            migrationBuilder.DropColumn(
                name: "Address",
                schema: "Workflow",
                table: "workflow_instances");

            migrationBuilder.DropColumn(
                name: "DepartmentCode",
                schema: "Workflow",
                table: "workflow_instances");

            migrationBuilder.DropColumn(
                name: "DueAt",
                schema: "Workflow",
                table: "workflow_instances");

            migrationBuilder.DropColumn(
                name: "Latitude",
                schema: "Workflow",
                table: "workflow_instances");

            migrationBuilder.DropColumn(
                name: "Longitude",
                schema: "Workflow",
                table: "workflow_instances");

            migrationBuilder.DropColumn(
                name: "Notes",
                schema: "Workflow",
                table: "workflow_instances");

            migrationBuilder.DropColumn(
                name: "Priority",
                schema: "Workflow",
                table: "workflow_instances");

            migrationBuilder.DropColumn(
                name: "AssignedTeamId",
                schema: "Workflow",
                table: "work_items");
        }
    }
}
