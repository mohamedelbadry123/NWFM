using System.Text.Json;
using System.Xml.Linq;
using Auth.Application.Teams.Commands.CreateTeam;
using Auth.Application.Users.Models;
using Auth.Domain.Entities.Lookups;
using Auth.Infrastructure.Persistence;
using FormEngine.Application.Common.Interfaces;
using FormEngine.Domain.Entities;
using FormEngine.Infrastructure.Persistence;
using MediatR;
using Microsoft.EntityFrameworkCore;
using NWFM.Shared.Abstractions;
using NWFM.Shared.Integration.Workflow;
using NWFM.Shared.Organization;
using Tasks.Domain.Entities;
using Tasks.Infrastructure.Persistence;
using Workflow.Application.Commands.CreateWorkflowDraft;
using Workflow.Application.Commands.PublishWorkflowVersion;
using Workflow.Application.Commands.SaveWorkflowDraftXml;
using Workflow.Application.Integrations;
using Workflow.Application.Workspace;
using Workflow.Domain.Entities;
using Workflow.Domain.Enums;
using Workflow.Infrastructure.Persistence;

namespace NWFM.Api.Services;

public sealed record ClientDemoSeedResult(
    Guid DefinitionId,
    Guid VersionId,
    string Name,
    bool Created,
    IReadOnlyList<Guid> StartedInstanceIds,
    string Location,
    IReadOnlyList<string>? Teams = null);

/// <summary>
/// A complete, realistic flow for client demonstrations, built from configuration up: a department and
/// field activity type, a working calendar and SLA, an assignment group, Form Engine forms, two Task Types,
/// two child workflows and the main "Leak Repair Request" workflow, published and ready to start.
/// It calls no external system. Additive and idempotent: anything that already exists is reused, never
/// rewritten, so it is safe to call again; each call may also start a few sample instances.
/// </summary>
public sealed class ClientDemoSeed(
    WorkflowDbContext db,
    AuthDbContext auth,
    FormEngineDbContext forms,
    TasksDbContext tasks,
    IFormPublisher formPublisher,
    IWorkflowReferenceData references,
    IWorkflowWorkspace workspace,
    ISender sender,
    ICurrentTenant currentTenant)
{
    public const string MainKey = "DEMO-OPS-LEAK";
    private const string DepartmentCode = "DEMO-NETWORK";
    private const string ActivityCode = "LEAK-REPAIR";
    private const string By = "client-demo";
    private static readonly XNamespace Ns = "https://privora.io/workflow/v1";
    private static string Json(object value) => JsonSerializer.Serialize(value, IntegrationJson.Options);

    private sealed record Field(string Key, string LabelEn, string LabelAr, string Type, bool Required, (string Value, string En, string Ar)[]? Choices = null);

    public async Task<ClientDemoSeedResult> SeedAsync(Guid actor, int sampleInstances, CancellationToken ct)
    {
        var tenant = currentTenant.OrganizationId;
        var now = DateTime.UtcNow;

        // 1. Classification: department, activity source and field activity type.
        if (!await auth.Departments.AnyAsync(d => d.Code == DepartmentCode, ct))
            auth.Departments.Add(Department.Create(DepartmentCode, "Water Network Operations", "عمليات شبكة المياه"));
        if (!await auth.ActivitySources.AnyAsync(s => s.Code == "NWFM", ct))
            auth.ActivitySources.Add(ActivitySource.Create("NWFM", "NWFM", "NWFM", ActivitySourceKinds.Internal, null));
        if (!await auth.FieldActivityTypes.AnyAsync(f => f.Code == ActivityCode, ct))
            auth.FieldActivityTypes.Add(FieldActivityType.Create(ActivityCode, "Leak Repair", "إصلاح التسربات", ["NWFM"]));
        await auth.SaveChangesAsync(ct);

        // 2. Working calendar and the SLA every step of this activity uses.
        var calendar = await db.BusinessCalendars.SingleOrDefaultAsync(c => c.Code == "DEMO-OPS", ct);
        if (calendar is null)
        {
            calendar = BusinessCalendar.Create("DEMO-OPS", "Operations — Sunday to Thursday", "Asia/Riyadh", now, tenant, "العمليات — من الأحد إلى الخميس");
            foreach (var day in new[] { DayOfWeek.Sunday, DayOfWeek.Monday, DayOfWeek.Tuesday, DayOfWeek.Wednesday, DayOfWeek.Thursday })
                calendar.AddPeriod(day, TimeSpan.FromHours(8), TimeSpan.FromHours(16), now);
            db.BusinessCalendars.Add(calendar);
        }
        if (!await db.SlaPolicies.AnyAsync(p => p.PolicyCode == "DEMO-OPS", ct))
        {
            var policy = SlaPolicy.Create("DEMO-OPS", "Leak repair — 8 working hours", 8, SlaDurationUnit.Hours, calendar.Id, now, tenant, "إصلاح التسرب — 8 ساعات عمل");
            policy.BindFieldActivity(DepartmentCode, ActivityCode);
            db.SlaPolicies.Add(policy);
        }

        // 3. The operations team: the caller and the seeded operator take every step.
        var group = await db.AssignmentGroups.SingleOrDefaultAsync(g => g.Code == "DEMO-OPS-TEAM", ct);
        if (group is null)
        {
            group = WorkflowAssignmentGroup.Create(tenant, "DEMO-OPS-TEAM", "Operations team", AssignmentStrategy.Manual, now, "فريق العمليات");
            db.AssignmentGroups.Add(group);
        }
        await db.SaveChangesAsync(ct);
        var members = await auth.Users.Where(u => u.Id == actor || u.UserName == OperationsOperatorSeed.UserName)
            .Select(u => new { u.Id, u.UserName }).ToListAsync(ct);
        foreach (var user in members)
        {
            var participant = await db.Participants.SingleOrDefaultAsync(p => p.UserId == user.Id, ct);
            if (participant is null)
            {
                var name = user.UserName == OperationsOperatorSeed.UserName ? "Operations operator" : user.UserName ?? "Administrator";
                participant = WorkflowParticipant.Create(tenant, user.Id, name, user.UserName ?? "", now);
                db.Participants.Add(participant);
                await db.SaveChangesAsync(ct);
            }
            if (!await db.GroupMembers.AnyAsync(m => m.AssignmentGroupId == group.Id && m.ParticipantId == participant.Id, ct))
                db.GroupMembers.Add(WorkflowGroupMember.Create(group.Id, participant.Id, canClaim: true, isPrimary: false, now));
        }
        await db.SaveChangesAsync(ct);

        // 4. Forms people fill at each step, and the Task Types that own them.
        var complaint = await FormAsync("DEMO-OPS-COMPLAINT", "Complaint registration", "تسجيل البلاغ", now, ct,
            new Field("customer_name", "Customer name", "اسم العميل", "text", true),
            new Field("contact_number", "Contact number", "رقم التواصل", "text", true),
            new Field("leak_location", "Leak location", "موقع التسرب", "memo", true),
            new Field("severity", "Severity", "درجة الخطورة", "single_choice", true,
                [("low", "Low", "منخفضة"), ("medium", "Medium", "متوسطة"), ("high", "High", "عالية")]));
        var inspection = await FormAsync("DEMO-OPS-INSPECTION", "Site inspection", "المعاينة الميدانية", now, ct,
            new Field("leak_confirmed", "Leak confirmed on site", "تم تأكيد التسرب في الموقع", "yes_no", true),
            new Field("pipe_diameter_mm", "Pipe diameter (mm)", "قطر الأنبوب (مم)", "numeric", false),
            new Field("inspection_notes", "Inspection notes", "ملاحظات المعاينة", "memo", true));
        var review = await FormAsync("DEMO-OPS-REVIEW", "Supervisor review", "مراجعة المشرف", now, ct,
            new Field("review_notes", "Review notes", "ملاحظات المراجعة", "memo", true));
        var schedule = await FormAsync("DEMO-OPS-SCHEDULE", "Crew scheduling", "جدولة الفريق", now, ct,
            new Field("crew_name", "Crew", "الفريق", "text", true),
            new Field("planned_date", "Planned date", "التاريخ المخطط", "date", true));
        var repair = await FormAsync("DEMO-OPS-REPAIR", "Repair report", "تقرير الإصلاح", now, ct,
            new Field("repair_method", "Repair method", "طريقة الإصلاح", "single_choice", true,
                [("clamp", "Repair clamp", "مشبك إصلاح"), ("pipe_replacement", "Pipe section replacement", "استبدال جزء من الأنبوب"), ("joint_sealing", "Joint sealing", "إحكام الوصلة")]),
            new Field("materials_used", "Materials used", "المواد المستخدمة", "memo", true),
            new Field("water_restored", "Water supply restored", "تمت إعادة الإمداد", "yes_no", true));
        var quality = await FormAsync("DEMO-OPS-QUALITY", "Quality check", "فحص الجودة", now, ct,
            new Field("quality_passed", "Work passed the quality check", "اجتاز العمل فحص الجودة", "yes_no", true),
            new Field("quality_notes", "Quality notes", "ملاحظات الجودة", "memo", false));
        var inspectionType = await TaskTypeAsync("DEMO-OPS-INSPECTION", "Leak Inspection", "فحص التسرب", now, ct, complaint.Id, inspection.Id, review.Id);
        var repairType = await TaskTypeAsync("DEMO-OPS-REPAIR", "Leak Repair Works", "أعمال إصلاح التسرب", now, ct, schedule.Id, repair.Id, quality.Id);

        // 5. Where it runs: the first active CBU and its cluster.
        var territory = await (from cbu in auth.Cbus
                               join cluster in auth.Clusters on cbu.ClusterCode equals cluster.Code
                               where cbu.IsActive && cluster.IsActive
                               orderby cluster.Code, cbu.Code
                               select new { Cluster = cluster.Code, Cbu = cbu.Code }).FirstOrDefaultAsync(ct)
            ?? throw new InvalidOperationException("Add an active cluster and CBU in Lookups before seeding the demo.");
        var scopes = new[] { new WorkflowOrganizationScope(OrgLevels.Cbu, territory.Cbu, territory.Cluster, territory.Cbu) };
        var activity = (await references.ListAsync("field-activity-types", null, ct)).Single(a => a.Code == ActivityCode);

        // 6. Two child workflows (the steps) and the main workflow (the main activities).
        var existing = await db.WorkflowDefinitions.SingleOrDefaultAsync(d => d.DefinitionKey == MainKey, ct);
        var main = existing ?? await DefinitionAsync(tenant, MainKey, "Leak Repair Request", "طلب إصلاح تسرب", now, ct);
        var created = existing is null || !await db.WorkflowVersions.AnyAsync(v => v.WorkflowDefinitionId == main.Id && v.Status == WorkflowVersionStatus.Published, ct);
        var inspectionChild = await DefinitionAsync(tenant, "DEMO-OPS-LEAK-INSPECTION", "Leak Inspection — steps", "فحص التسرب — الخطوات", now, ct);
        var repairChild = await DefinitionAsync(tenant, "DEMO-OPS-LEAK-REPAIR", "Leak Repair Works — steps", "أعمال إصلاح التسرب — الخطوات", now, ct);

        WorkflowWorkspaceDefinition ChildSettings(Guid taskTypeId, string node) => new(WorkflowWorkspaceDefinition.ChildKind, DesignerVersion: 3)
        { SchemaVersion = 2, OrganizationScopes = scopes, TaskTypeId = taskTypeId, ParentDefinitionId = main.Id, ParentNodeKey = node };
        XElement Step(string key, string name, FormDefinition form, Guid taskTypeId, string reworkTo, int order, string instructionsEn, string instructionsAr,
            object[]? rules = null) =>
            Node(key, "UserTask", name, new
            {
                taskTypeId,
                departmentCode = DepartmentCode,
                fieldActivityCode = ActivityCode,
                rejectTargetNodeKey = reworkTo,
                instructionsEn,
                instructionsAr,
                outputMappingJson = "{}",
                formSteps = new[] { new { id = key + "-form", formId = form.Id, versionNo = form.CurrentVersionNo, name = form.NameEn, rules = rules ?? [], otherwise = new { kind = "Next" } } }
            }, order, group.Id);

        var inspectionVersion = await PublishAsync(inspectionChild, ChildSettings(inspectionType.Id, "inspection"),
        [
            Node("start", "Start", "Start", null, 0),
            Step("register", "1.1 Register the complaint", complaint, inspectionType.Id, "register", 1,
                "Record the customer's details and where the leak is.", "سجّل بيانات العميل وموقع التسرب."),
            Step("inspect", "1.2 Inspect the site", inspection, inspectionType.Id, "register", 2,
                "Visit the site, confirm the leak and note the pipe size.", "قم بزيارة الموقع وتأكيد التسرب وتسجيل قطر الأنبوب.",
                [new
                {
                    id = NoLeakRule,
                    name = "No leak found on site",
                    when = new { match = "All", conditions = new[] { new { field = "leak_confirmed", @operator = "equal", value = false } }, groups = Array.Empty<object>() },
                    destination = new { kind = "Activity", target = "end" }
                }]),
            Step("review", "1.3 Supervisor review", review, inspectionType.Id, "inspect", 3,
                "Check the inspection and approve the repair.", "راجع المعاينة واعتمد الإصلاح."),
            Node("end", "End", "Inspection complete", null, 4)
        ], Chain("start", "register", "inspect", "review", "end"), actor, ct,
            isCurrent: version => ConfigOf(version, "inspect").Contains(NoLeakRule, StringComparison.Ordinal));
        var repairVersion = await PublishAsync(repairChild, ChildSettings(repairType.Id, "repair"),
        [
            Node("start", "Start", "Start", null, 0),
            Step("schedule", "2.1 Schedule the crew", schedule, repairType.Id, "schedule", 1,
                "Assign a crew and a date for the repair.", "حدد الفريق وموعد الإصلاح."),
            Step("fix", "2.2 Repair the leak", repair, repairType.Id, "schedule", 2,
                "Carry out the repair and record the method and materials.", "نفّذ الإصلاح وسجّل الطريقة والمواد المستخدمة."),
            Step("quality", "2.3 Quality check", quality, repairType.Id, "fix", 3,
                "Confirm the repair holds and the supply is restored.", "تأكد من سلامة الإصلاح وعودة الإمداد."),
            Node("end", "End", "Repair complete", null, 4)
        ], Chain("start", "schedule", "fix", "quality", "end"), actor, ct);

        XElement MainActivity(string key, string name, Guid taskTypeId, WorkflowDefinition child, Guid version, int order) => Node(key, "MainActivity", name, new
        {
            taskTypeId,
            departmentCode = DepartmentCode,
            fieldActivityCode = ActivityCode,
            definitionKey = child.DefinitionKey,
            versionId = version,
            outputMappings = new { }
        }, order);
        var mainSettings = new WorkflowWorkspaceDefinition(WorkflowWorkspaceDefinition.MainKind, DesignerVersion: 3)
        { SchemaVersion = 2, OrganizationScopes = scopes, FieldActivityTypeId = activity.Id, DepartmentCode = activity.ParentCode, FieldActivityCode = ActivityCode };
        var mainVersion = await PublishAsync(main, mainSettings,
        [
            Node("start", "Start", "Start", null, 0),
            MainActivity("inspection", "1 Leak Inspection", inspectionType.Id, inspectionChild, inspectionVersion, 1),
            MainActivity("repair", "2 Leak Repair Works", repairType.Id, repairChild, repairVersion, 2),
            Node("end", "End", "Leak repaired", null, 3)
        ], Chain("start", "inspection", "repair", "end"), actor, ct,
            isCurrent: version => ConfigOf(version, "inspection").Contains(inspectionVersion.ToString(), StringComparison.OrdinalIgnoreCase)
                && ConfigOf(version, "repair").Contains(repairVersion.ToString(), StringComparison.OrdinalIgnoreCase));

        // 7. A few requests so every screen has something to show.
        var location = new OrgLocation(territory.Cluster, territory.Cbu, null, null);
        var started = new List<Guid>();
        for (var i = 0; i < Math.Clamp(sampleInstances, 0, 10); i++)
        {
            var reference = $"LEAK-{now:yyMMdd}-{Random.Shared.Next(1000, 9999)}";
            var place = SamplePlaces[i % SamplePlaces.Length];
            var mainData = new WorkspaceMainData(DepartmentCode, SamplePriorities[i % SamplePriorities.Length], now.AddDays(2 + i).Date.AddHours(13),
                $"Reported by a customer near {place.Address}.", place.Lat, place.Lng, place.Address);
            var result = await workspace.StartAsync(main.Id, new WorkspaceStartInput(Guid.NewGuid(), reference, IsDemo: false, location, mainData), actor, administrator: true, ct);
            if (result.IsFailure) throw new InvalidOperationException($"Starting a sample request failed: {result.Error.Message}");
            started.Add(result.Value);
        }
        var teams = await TeamsAsync(territory.Cluster, territory.Cbu, ct);
        return new(main.Id, mainVersion, main.Name, created, started, $"{territory.Cluster} / {territory.Cbu}", teams);
    }

    private const string NoLeakRule = "no-leak-on-site";
    private static readonly string[] SamplePriorities = ["NORMAL", "HIGH", "URGENT", "LOW"];
    private static readonly (decimal Lat, decimal Lng, string Address)[] SamplePlaces =
    [
        (24.6617m, 46.7383m, "Al Malaz, Riyadh"),
        (24.6908m, 46.6855m, "Al Olaya, Riyadh"),
        (24.7743m, 46.7386m, "Al Nakheel, Riyadh"),
        (24.6372m, 46.7116m, "Al Murabba, Riyadh"),
    ];

    /// <summary>
    /// Field crews to hand steps to: two whose territory covers the demo location, department and
    /// activity type, and one elsewhere so the eligible-team list visibly leaves it out. Each crew signs
    /// in with its code (e.g. <c>crew-a</c>) and the demo password. Existing crews are left alone.
    /// </summary>
    private async Task<IReadOnlyList<string>> TeamsAsync(string cluster, string cbu, CancellationToken ct)
    {
        var elsewhere = await (from other in auth.Cbus
                               join c in auth.Clusters on other.ClusterCode equals c.Code
                               where other.IsActive && c.IsActive && c.Code != cluster
                               orderby c.Code, other.Code
                               select other.Code).FirstOrDefaultAsync(ct);
        var crews = new List<(string Name, string Code, string Cbu)>
        {
            ("Network crew A", "crew-a", cbu),
            ("Network crew B", "crew-b", cbu),
        };
        if (elsewhere is not null) crews.Add(("Network crew — other region", "crew-other", elsewhere));
        var made = new List<string>();
        foreach (var crew in crews)
        {
            if (await auth.Teams.AnyAsync(t => t.Name == crew.Name, ct) || await auth.Users.AnyAsync(u => u.UserName == crew.Code, ct)) continue;
            var created = await sender.Send(new CreateTeamCommand
            {
                Name = crew.Name,
                UserCode = crew.Code,
                Password = DemoCrewPassword,
                IsActive = true,
                Scopes = [new OrgScopeAssignmentDto { Level = OrgLevels.Cbu, Code = crew.Cbu, DepartmentCodes = [DepartmentCode], ActivityTypeCodes = [ActivityCode] }],
            }, ct);
            if (created.IsFailure) throw new InvalidOperationException($"{crew.Name}: {created.Error.Message}");
            made.Add(crew.Code);
        }
        return made;
    }

    /// <summary>The demo crews' sign-in password, for local demonstrations only.</summary>
    public const string DemoCrewPassword = "FieldCrew1!";

    private string ConfigOf(WorkflowVersion version, string nodeKey) =>
        db.ActivityDefinitions.AsNoTracking().Where(d => d.WorkflowVersionId == version.Id && d.NodeKey == nodeKey)
            .Select(d => d.ConfigurationJson).FirstOrDefault() ?? "";

    private async Task<FormDefinition> FormAsync(string code, string nameEn, string nameAr, DateTime now, CancellationToken ct, params Field[] fields)
    {
        var form = await forms.FormDefinitions.SingleOrDefaultAsync(f => f.Code == code, ct);
        if (form is null)
        {
            form = FormDefinition.Create(code, nameEn, nameAr, "GENERAL", DepartmentCode, ActivityCode, By, now);
            var schema = Json(new
            {
                name_en = nameEn,
                name_ar = nameAr,
                elements = fields.Select(f => f.Choices is null
                    ? (object)new { type = f.Type, data_name = f.Key, label_en = f.LabelEn, label_ar = f.LabelAr, required = f.Required }
                    : new
                    {
                        type = f.Type,
                        data_name = f.Key,
                        label_en = f.LabelEn,
                        label_ar = f.LabelAr,
                        required = f.Required,
                        choices = f.Choices.Select(c => new { value = c.Value, label_en = c.En, label_ar = c.Ar })
                    })
            });
            form.SetSchema(schema, nameEn, nameAr, By, now);
            forms.FormDefinitions.Add(form);
            await forms.SaveChangesAsync(ct);
        }
        if (form.CurrentVersionNo is null)
        {
            var published = await formPublisher.PublishAsync(form.Id, By, ct);
            if (published.IsFailure) throw new InvalidOperationException($"{code}: {published.Error.Message}");
            await forms.Entry(form).ReloadAsync(ct);
        }
        return form;
    }

    private async Task<TaskType> TaskTypeAsync(string code, string nameEn, string nameAr, DateTime now, CancellationToken ct, params Guid[] formIds)
    {
        var type = await tasks.TaskTypes.SingleOrDefaultAsync(t => t.Code == code, ct);
        if (type is not null) return type;
        type = TaskType.Create(code, nameEn, nameAr, "Client demonstration", "عرض توضيحي للعملاء", formIds, null, By, now);
        tasks.TaskTypes.Add(type);
        await tasks.SaveChangesAsync(ct);
        return type;
    }

    private async Task<WorkflowDefinition> DefinitionAsync(Guid tenant, string key, string name, string nameAr, DateTime now, CancellationToken ct)
    {
        var definition = await db.WorkflowDefinitions.SingleOrDefaultAsync(d => d.DefinitionKey == key, ct);
        if (definition is not null) return definition;
        definition = WorkflowDefinition.Create(tenant, key, name, now, nameAr, "Client demonstration flow.");
        db.WorkflowDefinitions.Add(definition);
        await db.SaveChangesAsync(ct);
        return definition;
    }

    /// <summary>Returns the published version, publishing the given design only when none exists yet.</summary>
    /// <remarks>
    /// <paramref name="isCurrent"/> lets a later seed upgrade an older published design (a new routing
    /// rule, a new child version): when it says no, the design is published again as the next version.
    /// Running requests stay pinned to the version they started on.
    /// </remarks>
    private async Task<Guid> PublishAsync(WorkflowDefinition definition, WorkflowWorkspaceDefinition settings, List<XElement> nodes, List<XElement> edges, Guid actor, CancellationToken ct,
        Func<WorkflowVersion, bool>? isCurrent = null)
    {
        var published = await db.WorkflowVersions.Where(v => v.WorkflowDefinitionId == definition.Id && v.Status == WorkflowVersionStatus.Published)
            .OrderByDescending(v => v.VersionNumber).FirstOrDefaultAsync(ct);
        if (published is not null && (isCurrent is null || isCurrent(published))) return published.Id;
        var draft = await db.WorkflowVersions.Where(v => v.WorkflowDefinitionId == definition.Id && v.Status == WorkflowVersionStatus.Draft)
            .OrderByDescending(v => v.VersionNumber).FirstOrDefaultAsync(ct);
        if (draft is null)
        {
            var createdDraft = await sender.Send(new CreateWorkflowDraftCommand(definition.Id, actor), ct);
            if (createdDraft.IsFailure) throw new InvalidOperationException(createdDraft.Error.Message);
            draft = (await db.WorkflowVersions.FindAsync([createdDraft.Value.Id], ct))!;
        }
        var xml = new XElement(Ns + "Workflow", new XAttribute("workspaceJson", Json(settings)), new XElement(Ns + "Activities", nodes), new XElement(Ns + "Transitions", edges));
        var saved = await sender.Send(new SaveWorkflowDraftXmlCommand(draft.Id, xml.ToString()), ct);
        if (saved.IsFailure) throw new InvalidOperationException($"{definition.Name}: {saved.Error.Message}");
        var result = await sender.Send(new PublishWorkflowVersionCommand(draft.Id, actor), ct);
        if (result.IsFailure) throw new InvalidOperationException($"{definition.Name}: {result.Error.Code}: {result.Error.Message}");
        return draft.Id;
    }

    private static XElement Node(string key, string type, string name, object? config, int order, Guid? group = null)
    {
        var element = new XElement(Ns + "Activity", new XAttribute("nodeKey", key), new XAttribute("type", type), new XAttribute("name", name),
            new XAttribute("positionX", 240), new XAttribute("positionY", 40 + 150 * order),
            config is null ? null : new XAttribute("configurationJson", Json(config)),
            group is null ? null : new XAttribute("assignmentGroupId", group));
        // Each step offers Accept and a Reject that needs a comment and returns to its rework step.
        if (group is not null) element.Add(new XElement(Ns + "Outcomes",
            new XElement(Ns + "Outcome", new XAttribute("key", "APPROVE"), new XAttribute("name", "Accept"), new XAttribute("isDefault", true)),
            new XElement(Ns + "Outcome", new XAttribute("key", "REJECT"), new XAttribute("name", "Reject"), new XAttribute("requiresComment", true))));
        return element;
    }

    private static XElement Edge(string from, string to) => new(Ns + "Transition",
        new XAttribute("key", from + "-" + to), new XAttribute("from", from), new XAttribute("to", to), new XAttribute("priority", 0));

    private static List<XElement> Chain(params string[] keys) => keys.Zip(keys.Skip(1), (from, to) => Edge(from, to)).ToList();
}
