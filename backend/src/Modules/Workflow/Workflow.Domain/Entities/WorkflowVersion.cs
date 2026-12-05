namespace Workflow.Domain.Entities;

using NWFM.Shared.Domain;
using Workflow.Domain.Enums;

public sealed class WorkflowVersion : Entity
{
    public const string CurrentSchemaVersion = "1.0";

    public Guid WorkflowDefinitionId { get; private set; }
    public int VersionNumber { get; private set; }
    public WorkflowVersionStatus Status { get; private set; }
    public string XmlContent { get; private set; } = string.Empty;
    public string? XmlHash { get; private set; }
    public string SchemaVersion { get; private set; } = CurrentSchemaVersion;
    public string? DesignerJson { get; private set; }
    public string? WorkspaceJson { get; private set; }
    public string? PinnedChildVersionsJson { get; private set; }
    public void SetWorkspace(string? json) => WorkspaceJson = json;
    public void PinChildVersions(string json) => PinnedChildVersionsJson = json;
    public WorkflowValidationStatus ValidationStatus { get; private set; }
    public string? ValidationResultJson { get; private set; }
    public string? ChangeSummary { get; private set; }
    public Guid CreatedByUserId { get; private set; }
    public Guid? PublishedByUserId { get; private set; }
    public DateTime? PublishedAt { get; private set; }
    public byte[] RowVersion { get; private set; } = [];

    private readonly List<ActivityDefinition> _activities = [];
    private readonly List<WorkflowTransition> _transitions = [];
    private readonly List<WorkflowVariableDefinition> _variables = [];
    private readonly List<ActivityOutcomeDefinition> _outcomes = [];
    private readonly List<ActivityActionDefinition> _actions = [];

    public IReadOnlyList<ActivityDefinition> Activities => _activities.AsReadOnly();
    public IReadOnlyList<WorkflowTransition> Transitions => _transitions.AsReadOnly();
    public IReadOnlyList<WorkflowVariableDefinition> Variables => _variables.AsReadOnly();
    public IReadOnlyList<ActivityOutcomeDefinition> Outcomes => _outcomes.AsReadOnly();
    public IReadOnlyList<ActivityActionDefinition> Actions => _actions.AsReadOnly();

    private WorkflowVersion() { }

    public static WorkflowVersion CreateDraft(
        Guid workflowDefinitionId,
        int versionNumber,
        Guid createdByUserId,
        DateTime createdAt,
        string? changeSummary = null)
    {
        return new WorkflowVersion
        {
            Id = Guid.NewGuid(),
            WorkflowDefinitionId = workflowDefinitionId,
            VersionNumber = versionNumber,
            Status = WorkflowVersionStatus.Draft,
            XmlContent = string.Empty,
            SchemaVersion = CurrentSchemaVersion,
            ValidationStatus = WorkflowValidationStatus.NotValidated,
            CreatedByUserId = createdByUserId,
            ChangeSummary = changeSummary,
            CreatedAt = createdAt
        };
    }

    public WorkflowVersion CopyForValidation(string xml, string? designer, string? workspace,
        IEnumerable<ActivityDefinition> activities, IEnumerable<WorkflowTransition> transitions,
        IEnumerable<WorkflowVariableDefinition> variables, IEnumerable<ActivityAssignmentRule>? rules = null,
        IEnumerable<ActivityOutcomeDefinition>? outcomes = null, IEnumerable<ActivityActionDefinition>? actions = null)
    {
        var copy = new WorkflowVersion
        {
            Id = Id,
            WorkflowDefinitionId = WorkflowDefinitionId,
            VersionNumber = VersionNumber,
            Status = Status,
            XmlContent = xml,
            DesignerJson = designer,
            WorkspaceJson = workspace,
            PinnedChildVersionsJson = PinnedChildVersionsJson
        };
        copy._activities.AddRange(activities); copy._transitions.AddRange(transitions); copy._variables.AddRange(variables);
        if (rules is not null || outcomes is not null || actions is not null)
        {
            var assignments = (rules ?? []).ToList(); var results = (outcomes ?? []).ToList(); var operations = (actions ?? []).ToList();
            copy._outcomes.AddRange(results); copy._actions.AddRange(operations);
            foreach (var activity in copy._activities)
                activity.PopulateValidationRelations(assignments.Where(r => r.ActivityDefinitionId == activity.Id), results.Where(r => r.ActivityDefinitionId == activity.Id), operations.Where(r => r.ActivityDefinitionId == activity.Id));
        }

        return copy;
    }

    public string? PublishedBusinessStatusesJson { get; private set; }
    public void PinBusinessStatuses(string? json)
    {
        if (!IsDraft) throw new InvalidOperationException("Status bindings belong to an immutable published version.");
        PublishedBusinessStatusesJson = json;
    }

    public bool IsDraft => Status == WorkflowVersionStatus.Draft;

    public void UpdateDesignerJson(string designerJson, DateTime updatedAt)
    {
        DesignerJson = designerJson;
        SetUpdated(updatedAt);
    }

    public void UpdateXml(string xmlContent, string xmlHash, DateTime updatedAt)
    {
        XmlContent = xmlContent;
        XmlHash = xmlHash;
        ValidationStatus = WorkflowValidationStatus.NotValidated;
        ValidationResultJson = null;
        SetUpdated(updatedAt);
    }

    public void SetValidationResult(bool isValid, string resultJson, DateTime updatedAt)
    {
        ValidationStatus = isValid ? WorkflowValidationStatus.Valid : WorkflowValidationStatus.Invalid;
        ValidationResultJson = resultJson;
        SetUpdated(updatedAt);
    }

    public void Publish(Guid publishedByUserId, DateTime publishedAt)
    {
        Status = WorkflowVersionStatus.Published;
        PublishedByUserId = publishedByUserId;
        PublishedAt = publishedAt;
        ValidationStatus = WorkflowValidationStatus.Valid;
        SetUpdated(publishedAt);
    }

    public void Retire(DateTime updatedAt)
    {
        Status = WorkflowVersionStatus.Retired;
        SetUpdated(updatedAt);
    }
}
