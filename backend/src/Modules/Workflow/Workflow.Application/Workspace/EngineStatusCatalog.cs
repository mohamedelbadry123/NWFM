namespace Workflow.Application.Workspace;

/// <summary>Which kind of value a catalog entry describes, so one code can read differently per place.</summary>
public static class EngineStatusFamily
{
    /// <summary>The status of an instance, an activity or a task.</summary>
    public const string Work = "work";

    /// <summary>The state of a node on the live activity map.</summary>
    public const string Map = "map";

    /// <summary>How a Task Type visit is reported by the More Info response.</summary>
    public const string TaskTypeVisit = "taskTypeVisit";

    /// <summary>Who holds an open step.</summary>
    public const string Assignment = "assignment";
}

/// <summary>
/// One engine status as clients show it. <paramref name="Tone"/> is a colour family (blue, green, amber, red, slate,
/// violet); <paramref name="IsOpen"/> marks a task still waiting for a person; <paramref name="IsTerminal"/> marks a
/// status that never changes again; <paramref name="IsSuccess"/> marks a terminal status that finished the work.
/// <paramref name="Order"/> sorts legends and filters.
/// </summary>
public sealed record EngineStatusInfo(
    string Family,
    string Code,
    string NameEn,
    string NameAr,
    string Tone,
    bool IsOpen,
    bool IsTerminal,
    bool IsSuccess,
    int Order);

/// <summary>
/// The single source of the labels, colours and open/closed flags of every engine status. Clients load it once
/// and look statuses up by code instead of keeping their own tables, so a new status needs no client change.
/// Business statuses are separate: they are lookups the management application maintains.
/// </summary>
public static class EngineStatusCatalog
{
    private static EngineStatusInfo Work(string code, string en, string ar, string tone, int order,
        bool open = false, bool terminal = false, bool success = false) =>
        new(EngineStatusFamily.Work, code, en, ar, tone, open, terminal, success, order);

    private static EngineStatusInfo Of(string family, string code, string en, string ar, string tone, int order) =>
        new(family, code, en, ar, tone, false, false, false, order);

    public static IReadOnlyList<EngineStatusInfo> All { get; } =
    [
        Work("Pending", "Pending", "قيد الانتظار", "amber", 0, open: true),
        Work("Running", "In progress", "قيد التنفيذ", "blue", 1),
        Work("Suspended", "Suspended", "موقوف", "amber", 2),
        Work("Active", "Active", "نشط", "violet", 3),
        Work("Claimed", "In hand", "قيد العمل", "violet", 4, open: true),
        Work("Preparing", "Preparing", "قيد التجهيز", "slate", 5),
        Work("Completed", "Completed", "مكتمل", "green", 6, terminal: true, success: true),
        Work("Skipped", "Skipped", "تم التخطي", "slate", 7, terminal: true),
        Work("Cancelled", "Cancelled", "ملغي", "slate", 8, terminal: true),
        Work("Failed", "Failed", "فشل", "red", 9, terminal: true),

        Of(EngineStatusFamily.Map, "Completed", "Completed", "مكتملة", "green", 0),
        Of(EngineStatusFamily.Map, "Active", "Current", "الحالية", "violet", 1),
        Of(EngineStatusFamily.Map, "Pending", "Not reached", "لم تبدأ", "slate", 2),
        Of(EngineStatusFamily.Map, "Stopped", "Stopped", "متوقفة", "amber", 3),
        Of(EngineStatusFamily.Map, "Failed", "Failed", "فاشلة", "red", 4),

        Of(EngineStatusFamily.TaskTypeVisit, "Active", "Current", "الحالي", "blue", 0),
        Of(EngineStatusFamily.TaskTypeVisit, "Historical", "Finished", "منتهٍ", "slate", 1),
        Of(EngineStatusFamily.TaskTypeVisit, "Unconfigured", "Not configured", "غير مُعدّ", "amber", 2),
        Of(EngineStatusFamily.TaskTypeVisit, "Unavailable", "Unavailable", "غير متوفر", "slate", 3),

        Of(EngineStatusFamily.Assignment, "unassigned", "Unassigned", "غير مسندة", "slate", 0),
        Of(EngineStatusFamily.Assignment, "assigned", "Assigned", "مسندة", "blue", 1),
        Of(EngineStatusFamily.Assignment, "team", "FT assigned", "مسندة لفريق", "green", 2),
    ];
}
