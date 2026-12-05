using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Workflow.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class RuntimeBusinessStatuses : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "BusinessStatus",
                schema: "Workflow",
                table: "workflow_instances",
                type: "nvarchar(max)",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "ProposedActivityStatusCode",
                schema: "Workflow",
                table: "workflow_execution_tokens",
                type: "nvarchar(max)",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "BusinessStatus",
                schema: "Workflow",
                table: "activity_instances",
                type: "nvarchar(max)",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "BusinessStatus",
                schema: "Workflow",
                table: "workflow_instances");

            migrationBuilder.DropColumn(
                name: "ProposedActivityStatusCode",
                schema: "Workflow",
                table: "workflow_execution_tokens");

            migrationBuilder.DropColumn(
                name: "BusinessStatus",
                schema: "Workflow",
                table: "activity_instances");
        }
    }
}
