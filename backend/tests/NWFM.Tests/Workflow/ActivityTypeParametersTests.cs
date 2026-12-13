using System.Text.Json;
using FluentAssertions;
using FormEngine.Infrastructure.Integration;
using NWFM.Shared.Integration.Forms;
using NWFM.Shared.Results;

namespace NWFM.Tests.Modules.Workflow;

public class ActivityTypeParametersTests
{
    private const string Schema = """
        {"name_en":"Install","elements":[
          {"type":"text","data_name":"meter_no","label_en":"Meter number","required":true},
          {"type":"numeric","data_name":"phases","label_en":"Phases"}]}
        """;

    private static readonly IFormSchemaChecks Checks = new FormSchemaChecks();

    private static Dictionary<string, JsonElement> Answers(string json) =>
        JsonSerializer.Deserialize<Dictionary<string, JsonElement>>(json)!;

    [Fact]
    public void A_usable_schema_passes_and_unusable_ones_are_explained()
    {
        Checks.CheckSchema(Schema).Should().BeNull();
        Checks.CheckSchema("not json").Should().Contain("valid JSON");
        Checks.CheckSchema("""{"elements":[]}""").Should().Contain("at least one field");
        Checks.CheckSchema("""{"elements":[{"type":"text","data_name":"a"},{"type":"text","data_name":"A"}]}""")
            .Should().Contain("more than once");
    }

    [Fact]
    public void Answers_are_held_to_the_schema_rules()
    {
        var missing = Checks.CheckAnswers(Schema, new Dictionary<string, object?>());
        missing.Should().ContainSingle(i => i.Field == "meter_no");

        var ok = Checks.CheckAnswers(Schema, new Dictionary<string, object?> { ["meter_no"] = JsonSerializer.SerializeToElement("M-1") });
        ok.Should().BeEmpty();
    }

    [Fact]
    public void A_start_stores_the_schema_it_was_filled_against_and_the_answers()
    {
        var result = global::Workflow.Infrastructure.Services.WorkflowWorkspace.CheckParameters(
            Schema, Answers("""{"meter_no":"M-1"}"""), Checks);
        result.IsSuccess.Should().BeTrue();
        result.Value.SchemaJson.Should().Be(Schema);
        JsonDocument.Parse(result.Value.ValuesJson!).RootElement.GetProperty("meter_no").GetString().Should().Be("M-1");
    }

    [Fact]
    public void A_start_missing_a_required_parameter_is_refused()
    {
        var result = global::Workflow.Infrastructure.Services.WorkflowWorkspace.CheckParameters(Schema, Answers("{}"), Checks);
        result.IsFailure.Should().BeTrue();
        result.Error.Message.Should().Contain("meter_no");
    }

    [Fact]
    public void A_type_with_no_parameters_takes_none()
    {
        Func<string?, Dictionary<string, JsonElement>?, IFormSchemaChecks?, Result<(string? SchemaJson, string? ValuesJson)>> access = global::Workflow.Infrastructure.Services.WorkflowWorkspace.CheckParameters;
        access(null, null, Checks).Value.SchemaJson.Should().BeNull();
        access(null, Answers("""{"x":1}"""), Checks).IsFailure.Should().BeTrue();
    }

    [Fact]
    public void An_activity_keeps_the_parameters_it_was_started_with()
    {
        var type = Auth.Domain.Entities.Lookups.FieldActivityType.Create("INST", "Install", "تركيب", ["INTERNAL"]);
        type.SetParametersSchema("  " + Schema + "  ");
        type.ParametersSchemaJson.Should().Be(Schema.Trim());
        type.SetParametersSchema(" ");
        type.ParametersSchemaJson.Should().BeNull();
    }
}
