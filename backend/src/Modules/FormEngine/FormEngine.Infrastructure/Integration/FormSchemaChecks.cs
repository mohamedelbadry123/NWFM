using FormEngine.Application.Common.Schema;
using NWFM.Shared.Integration.Forms;

namespace FormEngine.Infrastructure.Integration;

/// <summary>The form engine's schema parser and answer validator, offered to modules that only hold a schema.</summary>
internal sealed class FormSchemaChecks : IFormSchemaChecks
{
    public string? CheckSchema(string schemaJson)
    {
        if (!FormSchemaParser.IsValidJson(schemaJson)) return "The parameters schema must be valid JSON.";
        if (!FormSchemaParser.HasElements(schemaJson)) return "The parameters schema must contain at least one field.";
        try
        {
            var schema = FormSchemaParser.Parse(schemaJson);
            var duplicate = schema.Fields.GroupBy(f => f.DataName.Trim(), StringComparer.OrdinalIgnoreCase).FirstOrDefault(g => g.Count() > 1);
            return duplicate is null ? null : $"The field name \"{duplicate.Key}\" is used more than once.";
        }
        catch (Exception e) when (e is System.Text.Json.JsonException or InvalidOperationException or FormatException)
        {
            return "The parameters schema could not be read.";
        }
    }

    public IReadOnlyList<FormSchemaAnswerIssue> CheckAnswers(string schemaJson, IReadOnlyDictionary<string, object?> answers)
    {
        var schema = FormSchemaParser.Parse(schemaJson);
        return FormAnswerValidator.Validate(schema, answers, DateTime.UtcNow)
            .Select(e => new FormSchemaAnswerIssue(e.DataName, e.Message)).ToList();
    }
}
