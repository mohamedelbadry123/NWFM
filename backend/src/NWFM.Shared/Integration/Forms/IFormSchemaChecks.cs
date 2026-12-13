namespace NWFM.Shared.Integration.Forms;

/// <summary>One answer a schema refused: the field's data name and why.</summary>
public sealed record FormSchemaAnswerIssue(string Field, string Message);

/// <summary>
/// Schema and answer checks other modules need without a form engine reference: a lookup that carries its own
/// parameter schema (activity types) and a start that fills it. Pure functions of their input; nothing is stored.
/// </summary>
public interface IFormSchemaChecks
{
    /// <summary>Why a form-builder document cannot be used (not JSON, no fields, repeated field names), or null when it can.</summary>
    string? CheckSchema(string schemaJson);

    /// <summary>The answers that break their field's rules, keyed by <c>data_name</c>. Empty when all is well.</summary>
    IReadOnlyList<FormSchemaAnswerIssue> CheckAnswers(string schemaJson, IReadOnlyDictionary<string, object?> answers);
}
