using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Workflow.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddInstanceParameters : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "ParametersJson",
                schema: "Workflow",
                table: "workflow_instances",
                type: "nvarchar(max)",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "ParametersSchemaJson",
                schema: "Workflow",
                table: "workflow_instances",
                type: "nvarchar(max)",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "ParametersJson",
                schema: "Workflow",
                table: "workflow_instances");

            migrationBuilder.DropColumn(
                name: "ParametersSchemaJson",
                schema: "Workflow",
                table: "workflow_instances");
        }
    }
}
