using Microsoft.Data.SqlClient;
using NWFM.Api.Hosting;
using NWFM.Tests.Infrastructure;
using NWFM.Tests.Modules.Workflow;

namespace NWFM.Tests.Security;

public sealed class TenantDatabaseUpgradeTests
{
    [MappingSqlFact]
    public async Task ExistingGlobalDefaultsCanBeBoundButForeignOrUnownedRowsAreRejected()
    {
        await using var database = await OwnedLocalDb.CreateAsync();
        var tenant = Guid.NewGuid();
        await using var connection = new SqlConnection(database.ConnectionString);
        await connection.OpenAsync();
        await using var command = connection.CreateCommand();
        command.CommandText = """
            EXEC('CREATE SCHEMA Workflow');
            CREATE TABLE Workflow.business_calendars (OrganizationId uniqueidentifier NULL);
            CREATE TABLE Workflow.sla_policies (OrganizationId uniqueidentifier NULL);
            CREATE TABLE Workflow.workflow_instances (OrganizationId uniqueidentifier NULL);
            INSERT Workflow.business_calendars VALUES (NULL);
            INSERT Workflow.sla_policies VALUES (NULL);
            """;
        await command.ExecuteNonQueryAsync();
        await TenantDatabaseBoundary.VerifyAsync(database.ConnectionString, tenant, true);

        command.CommandText = "INSERT Workflow.business_calendars VALUES (NEWID())";
        await command.ExecuteNonQueryAsync();
        var foreign = await Assert.ThrowsAsync<SqlException>(() => TenantDatabaseBoundary.VerifyAsync(database.ConnectionString, tenant, true));
        Assert.Equal(51002, foreign.Number);

        command.CommandText = "DELETE FROM Workflow.business_calendars WHERE OrganizationId IS NOT NULL; INSERT Workflow.workflow_instances VALUES (NULL)";
        await command.ExecuteNonQueryAsync();
        var unowned = await Assert.ThrowsAsync<SqlException>(() => TenantDatabaseBoundary.VerifyAsync(database.ConnectionString, tenant, true));
        Assert.Equal(51002, unowned.Number);
    }
}
