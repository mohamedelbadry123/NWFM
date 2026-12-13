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
using Workflow.Application.Commands.ClaimWorkItem;
using Workflow.Application.Commands.CompleteWorkItem;
using Workflow.Application.Commands.CreateWorkflowDraft;
using Workflow.Application.Commands.PublishWorkflowVersion;
using Workflow.Application.Commands.SaveWorkflowDraftXml;
using Workflow.Application.Integrations;
using Workflow.Application.Mapping;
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
/// Two complete, realistic flows for demonstrations, built from configuration up: a department and two field
/// activity types, a working calendar and SLAs, account-role step assignment, Form Engine forms, four Task Types, four child
/// workflows and two main workflows, published with their Activity, Task Type and Step statuses and ready to start.
/// <list type="bullet">
/// <item><b>Meter Replacement Technical Inspection</b>: the technical inspection, then the replacement.</item>
/// <item><b>Corrective Maintenance Follow-up</b>: post-repair assessment, then reinstatement and asphalt works.</item>
/// </list>
/// It calls no external system. Additive and idempotent: anything that already exists is reused, never
/// rewritten, so it is safe to call again; sample instances are started on request.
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
    public const string MeterKey = "DEMO-METER-INSPECTION";
    public const string CorrectiveKey = "DEMO-CORRECTIVE-MAINTENANCE";
    private const string DepartmentCode = "DEMO-NETWORK";
    private const string MeterActivityCode = "METER-REPLACEMENT";
    private const string CorrectiveActivityCode = "CORRECTIVE-MAINT";
    private const string By = "client-demo";
    private static readonly XNamespace Ns = "https://privora.io/workflow/v1";
    private static string Json(object value) => JsonSerializer.Serialize(value, IntegrationJson.Options);

    private sealed record Field(string Key, string LabelEn, string LabelAr, string Type, bool Required, (string Value, string En, string Ar)[]? Choices = null);

    /// <summary>When this yes/no answer is "no" the child workflow ends early: there is nothing further to do.</summary>
    private sealed record EarlyEnd(string Field, string RuleId, string Name);

    private sealed record StepSpec(string Key, string Name, string InstructionsEn, string InstructionsAr,
        string FormCode, string FormEn, string FormAr, Field[] Fields, EarlyEnd? EarlyEnd = null);

    private sealed record TaskSpec(string TypeCode, string TypeEn, string TypeAr, string ChildKey, string ChildEn, string ChildAr, string Node, StepSpec[] Steps);

    private sealed record FlowSpec(string Key, string NameEn, string NameAr, string ActivityCode, string ActivityEn, string ActivityAr,
        string SlaCode, string SlaEn, string SlaAr, int SlaHours, string ReferencePrefix, TaskSpec[] Tasks);

    /// <summary>What both flows share, resolved once per call.</summary>
    private sealed record Shared(Guid Tenant, DateTime Now, Guid Actor, Guid[] Roles, WorkflowOrganizationScope[] Scopes);

    private static readonly FlowSpec[] Flows =
    [
        new(MeterKey, "Meter Replacement Technical Inspection", "فحص فني لتغيير عداد", MeterActivityCode, "Meter Replacement", "تغيير العداد",
            "DEMO-OPS-METER", "Meter replacement — 8 working hours", "تغيير العداد — 8 ساعات عمل", 8, "MTR",
        [
            new("DEMO-MTR-INSPECTION", "Meter Technical Inspection", "الفحص الفني للعداد", "DEMO-METER-INSPECTION-STEPS", "Meter Technical Inspection — steps", "الفحص الفني للعداد — الخطوات", "inspection",
            [
                new("register", "1.1 Register the request", "Record the customer, the account and why the meter must be replaced.", "سجّل بيانات العميل والحساب وسبب تغيير العداد.",
                    "DEMO-MTR-REQUEST", "Meter replacement request", "طلب تغيير عداد",
                    [new("customer_name", "Customer name", "اسم العميل", "text", true),
                     new("account_number", "Account number", "رقم الحساب", "text", true),
                     new("meter_number", "Current meter number", "رقم العداد الحالي", "text", true),
                     new("reason", "Reason for replacement", "سبب التغيير", "single_choice", true,
                        [("faulty", "Faulty reading", "قراءة خاطئة"), ("stopped", "Meter stopped", "العداد متوقف"), ("tampered", "Suspected tampering", "اشتباه بالعبث"), ("aged", "End of service life", "انتهاء العمر الافتراضي")])]),
                new("inspect", "1.2 Inspect the meter on site", "Visit the site, read the meter and check its condition and seals.", "قم بزيارة الموقع وقراءة العداد وفحص حالته والأختام.",
                    "DEMO-MTR-SITE-CHECK", "Meter site check", "فحص العداد في الموقع",
                    [new("meter_reading", "Current reading (m³)", "القراءة الحالية (م³)", "numeric", true),
                     new("meter_condition", "Meter condition", "حالة العداد", "single_choice", true,
                        [("serviceable", "Serviceable", "صالح"), ("damaged", "Damaged", "تالف"), ("stopped", "Stopped", "متوقف"), ("tampered", "Tampered", "تم العبث به")]),
                     new("seal_intact", "Seal intact", "الختم سليم", "yes_no", true),
                     new("replacement_required", "Replacement required", "التغيير مطلوب", "yes_no", true),
                     new("inspection_notes", "Inspection notes", "ملاحظات الفحص", "memo", false)],
                    new EarlyEnd("replacement_required", "no-replacement-needed", "Meter is serviceable, no replacement needed")),
                new("review", "1.3 Supervisor approval", "Check the findings and approve the replacement.", "راجع نتائج الفحص واعتمد التغيير.",
                    "DEMO-MTR-APPROVAL", "Replacement approval", "اعتماد التغيير",
                    [new("approval_notes", "Approval notes", "ملاحظات الاعتماد", "memo", true)]),
            ]),
            new("DEMO-MTR-REPLACEMENT", "Meter Replacement", "تغيير العداد", "DEMO-METER-REPLACEMENT-STEPS", "Meter Replacement — steps", "تغيير العداد — الخطوات", "replacement",
            [
                new("schedule", "2.1 Schedule the crew", "Assign a crew and a date for the replacement.", "حدد الفريق وموعد التغيير.",
                    "DEMO-MTR-SCHEDULE", "Crew scheduling", "جدولة الفريق",
                    [new("crew_name", "Crew", "الفريق", "text", true), new("planned_date", "Planned date", "التاريخ المخطط", "date", true)]),
                new("replace", "2.2 Replace the meter", "Swap the meter and record the old and new readings.", "استبدل العداد وسجّل القراءة القديمة والجديدة.",
                    "DEMO-MTR-REPLACE", "Meter replacement report", "تقرير تغيير العداد",
                    [new("old_reading", "Old meter final reading (m³)", "القراءة النهائية للعداد القديم (م³)", "numeric", true),
                     new("new_meter_number", "New meter number", "رقم العداد الجديد", "text", true),
                     new("new_reading", "New meter initial reading (m³)", "القراءة الابتدائية للعداد الجديد (م³)", "numeric", true),
                     new("materials_used", "Fittings used", "التركيبات المستخدمة", "memo", false)]),
                new("commission", "2.3 Commissioning check", "Confirm the new meter runs and the customer accepts the work.", "تأكد من عمل العداد الجديد وموافقة العميل.",
                    "DEMO-MTR-COMMISSION", "Commissioning check", "فحص التشغيل",
                    [new("meter_running", "New meter registers flow", "العداد الجديد يسجّل التدفق", "yes_no", true),
                     new("no_leak", "No leak at the fittings", "لا يوجد تسرب عند الوصلات", "yes_no", true),
                     new("customer_accepted", "Customer accepted the work", "وافق العميل على العمل", "yes_no", true)]),
            ]),
        ]),
        new(CorrectiveKey, "Corrective Maintenance Follow-up", "الصيانة العلاجية — متابعة ما بعد الإصلاح", CorrectiveActivityCode, "Corrective Maintenance", "الصيانة العلاجية",
            "DEMO-OPS-CORRECTIVE", "Corrective maintenance — 16 working hours", "الصيانة العلاجية — 16 ساعة عمل", 16, "CM",
        [
            new("DEMO-CM-ASSESSMENT", "Post-Repair Assessment", "تقييم ما بعد الإصلاح", "DEMO-CORRECTIVE-ASSESSMENT-STEPS", "Post-Repair Assessment — steps", "تقييم ما بعد الإصلاح — الخطوات", "assessment",
            [
                new("inspect", "1.1 Inspect the repaired site", "Check the excavation after the repair: settlement, backfill and surface damage.", "افحص موقع الحفر بعد الإصلاح: الهبوط والردم وتلف السطح.",
                    "DEMO-CM-SITE", "Repaired site inspection", "معاينة موقع الإصلاح",
                    [new("repair_reference", "Repair job reference", "مرجع أمر الإصلاح", "text", true),
                     new("backfill_condition", "Backfill condition", "حالة الردم", "single_choice", true,
                        [("good", "Good", "جيدة"), ("settled", "Settled", "هابطة"), ("collapsed", "Collapsed", "منهارة")]),
                     new("surface_type", "Surface type", "نوع السطح", "single_choice", true,
                        [("asphalt", "Asphalt", "أسفلت"), ("concrete", "Concrete", "خرسانة"), ("tiles", "Paving tiles", "بلاط"), ("soil", "Soil", "تربة")]),
                     new("reinstatement_needed", "Reinstatement needed", "إعادة الوضع مطلوبة", "yes_no", true),
                     new("site_notes", "Site notes", "ملاحظات الموقع", "memo", false)],
                    new EarlyEnd("reinstatement_needed", "no-reinstatement-needed", "Site is in good order, no reinstatement needed")),
                new("estimate", "1.2 Estimate the reinstatement", "Measure the area to restore and estimate the cost.", "قس المساحة المطلوب إعادتها وقدّر التكلفة.",
                    "DEMO-CM-ESTIMATE", "Reinstatement estimate", "تقدير إعادة الوضع",
                    [new("length_m", "Length (m)", "الطول (م)", "numeric", true),
                     new("width_m", "Width (m)", "العرض (م)", "numeric", true),
                     new("estimated_cost", "Estimated cost", "التكلفة التقديرية", "numeric", true)]),
                new("approve", "1.3 Supervisor approval", "Approve the estimate and release the works.", "اعتمد التقدير وأصدر أمر الأعمال.",
                    "DEMO-CM-APPROVAL", "Works approval", "اعتماد الأعمال",
                    [new("approval_notes", "Approval notes", "ملاحظات الاعتماد", "memo", true)]),
            ]),
            new("DEMO-CM-REINSTATEMENT", "Reinstatement and Asphalt Works", "إعادة الوضع وأعمال السفلتة", "DEMO-CORRECTIVE-REINSTATEMENT-STEPS", "Reinstatement and Asphalt Works — steps", "إعادة الوضع وأعمال السفلتة — الخطوات", "reinstatement",
            [
                new("schedule", "2.1 Schedule the works", "Assign the contractor and a date for the reinstatement.", "حدد المقاول وموعد إعادة الوضع.",
                    "DEMO-CM-SCHEDULE", "Works scheduling", "جدولة الأعمال",
                    [new("contractor", "Contractor", "المقاول", "text", true), new("planned_date", "Planned date", "التاريخ المخطط", "date", true)]),
                new("execute", "2.2 Reinstate and asphalt", "Compact the backfill, lay the surface and record what was done.", "دُكّ الردم ونفّذ السفلتة وسجّل ما تم.",
                    "DEMO-CM-WORKS", "Reinstatement works report", "تقرير أعمال إعادة الوضع",
                    [new("backfill_compacted", "Backfill compacted", "تم دك الردم", "yes_no", true),
                     new("asphalt_thickness_cm", "Asphalt thickness (cm)", "سماكة الأسفلت (سم)", "numeric", false),
                     new("area_done_m2", "Area restored (m²)", "المساحة المعاد تأهيلها (م²)", "numeric", true),
                     new("materials_used", "Materials used", "المواد المستخدمة", "memo", true)]),
                new("final", "2.3 Final inspection", "Check the surface is level and reopen the road to traffic.", "تأكد من استواء السطح وأعد فتح الطريق للمرور.",
                    "DEMO-CM-FINAL", "Final inspection", "الفحص النهائي",
                    [new("surface_level", "Surface level and sound", "السطح مستوٍ وسليم", "yes_no", true),
                     new("traffic_reopened", "Road reopened to traffic", "تم فتح الطريق للمرور", "yes_no", true),
                     new("final_notes", "Final notes", "ملاحظات ختامية", "memo", false)]),
            ]),
        ]),
    ];

    /// <summary>
    /// Startup seeding for local development: runs with <c>DatabaseStartup:SeedData</c>, as the local administrator, and is
    /// switched off with <c>ClientDemo:SeedOnInitialize=false</c>. Starts sample requests only for flows it creates. A database
    /// without an active cluster and CBU is skipped with a warning rather than failing initialization.
    /// </summary>
    public static async Task InitializeAsync(IServiceProvider services, IConfiguration configuration, ILogger logger)
    {
        if (!configuration.GetValue("ClientDemo:SeedOnInitialize", true)) return;
        await services.GetRequiredService<StartupActorContext>().RunWorkspaceDemoAsync(async admin =>
        {
            try
            {
                foreach (var flow in await services.GetRequiredService<ClientDemoSeed>().SeedAsync(admin, 3, default, samplesOnlyForNewFlows: true))
                    logger.LogInformation("Client demo flow {Name}: {State}, {Started} sample requests started.", flow.Name, flow.Created ? "created" : "already present", flow.StartedInstanceIds.Count);
            }
            catch (InvalidOperationException ex)
            {
                logger.LogWarning("Client demo flows were not seeded: {Message}", ex.Message);
            }
        });
    }

    /// <summary>
    /// Builds (or reuses) both flows and starts <paramref name="sampleInstances"/> sample requests for each. With
    /// <paramref name="samplesOnlyForNewFlows"/> only a flow created by this call gets them, so a repeated startup
    /// seed never piles up requests.
    /// </summary>
    public async Task<IReadOnlyList<ClientDemoSeedResult>> SeedAsync(Guid actor, int sampleInstances, CancellationToken ct, bool samplesOnlyForNewFlows = false)
    {
        var tenant = currentTenant.OrganizationId;
        var now = DateTime.UtcNow;

        // 1. Classification: department, activity source and the two field activity types.
        if (!await auth.Departments.AnyAsync(d => d.Code == DepartmentCode, ct))
            auth.Departments.Add(Department.Create(DepartmentCode, "Water Network Operations", "عمليات شبكة المياه"));
        if (!await auth.ActivitySources.AnyAsync(s => s.Code == "NWFM", ct))
            auth.ActivitySources.Add(ActivitySource.Create("NWFM", "NWFM", "NWFM", ActivitySourceKinds.Internal, null));
        foreach (var flow in Flows)
            if (!await auth.FieldActivityTypes.AnyAsync(f => f.Code == flow.ActivityCode, ct))
                auth.FieldActivityTypes.Add(FieldActivityType.Create(flow.ActivityCode, flow.ActivityEn, flow.ActivityAr, ["NWFM"]));
        await auth.SaveChangesAsync(ct);

        // 2. Working calendar and one SLA per activity type.
        var calendar = await db.BusinessCalendars.SingleOrDefaultAsync(c => c.Code == "DEMO-OPS", ct);
        if (calendar is null)
        {
            calendar = BusinessCalendar.Create("DEMO-OPS", "Operations — Sunday to Thursday", "Asia/Riyadh", now, tenant, "العمليات — من الأحد إلى الخميس");
            foreach (var day in new[] { DayOfWeek.Sunday, DayOfWeek.Monday, DayOfWeek.Tuesday, DayOfWeek.Wednesday, DayOfWeek.Thursday })
                calendar.AddPeriod(day, TimeSpan.FromHours(8), TimeSpan.FromHours(16), now);
            db.BusinessCalendars.Add(calendar);
        }
        foreach (var flow in Flows)
            if (!await db.SlaPolicies.AnyAsync(p => p.PolicyCode == flow.SlaCode, ct))
            {
                var policy = SlaPolicy.Create(flow.SlaCode, flow.SlaEn, flow.SlaHours, SlaDurationUnit.Hours, calendar.Id, now, tenant, flow.SlaAr);
                policy.BindFieldActivity(DepartmentCode, flow.ActivityCode);
                db.SlaPolicies.Add(policy);
            }

        // 3. The operations team: the caller and the seeded operator take every step through their account roles.
        var roles = await DemoRoles.StepRolesAsync(auth, ct);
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
        }
        await db.SaveChangesAsync(ct);

        // 4. Where it runs: the first active CBU and its cluster.
        var territory = await (from cbu in auth.Cbus
                               join cluster in auth.Clusters on cbu.ClusterCode equals cluster.Code
                               where cbu.IsActive && cluster.IsActive
                               orderby cluster.Code, cbu.Code
                               select new { Cluster = cluster.Code, Cbu = cbu.Code }).FirstOrDefaultAsync(ct)
            ?? throw new InvalidOperationException("Add an active cluster and CBU in Lookups before seeding the demo.");
        var shared = new Shared(tenant, now, actor, roles, [new WorkflowOrganizationScope(OrgLevels.Cbu, territory.Cbu, territory.Cluster, territory.Cbu)]);
        var location = new OrgLocation(territory.Cluster, territory.Cbu, null, null);
        var teams = await TeamsAsync(territory.Cluster, territory.Cbu, ct);

        var results = new List<ClientDemoSeedResult>();
        foreach (var flow in Flows)
        {
            var (main, version, created) = await SeedFlowAsync(flow, shared, ct);
            var started = new List<Guid>();
            // 5. A few requests so every screen has something to show.
            if (!samplesOnlyForNewFlows || created)
                for (var i = 0; i < Math.Clamp(sampleInstances, 0, 10); i++)
                {
                    var reference = $"{flow.ReferencePrefix}-{now:yyMMdd}-{Random.Shared.Next(1000, 9999)}";
                    var place = SamplePlaces[i % SamplePlaces.Length];
                    var mainData = new WorkspaceMainData(DepartmentCode, SamplePriorities[i % SamplePriorities.Length], now.AddDays(2 + i).Date.AddHours(13),
                        $"{flow.NameEn} near {place.Address}.", place.Lat, place.Lng, place.Address);
                    var result = await workspace.StartAsync(main.Id, new WorkspaceStartInput(Guid.NewGuid(), reference, IsDemo: false, location, mainData), actor, administrator: true, ct);
                    if (result.IsFailure) throw new InvalidOperationException($"Starting a sample request failed: {result.Error.Message}");
                    started.Add(result.Value);
                    // The first requests are already part-way through, so More Info shows recorded answers, not only blanks.
                    await AdvanceAsync(result.Value, flow, actor, stepsToComplete: 2 - i, ct);
                }
            results.Add(new(main.Id, version, main.Name, created, started, $"{territory.Cluster} / {territory.Cbu}", teams));
        }
        return results;
    }

    /// <summary>One main workflow: its forms, Task Type and child workflow per main activity first, then the main design.</summary>
    private async Task<(WorkflowDefinition Main, Guid Version, bool Created)> SeedFlowAsync(FlowSpec flow, Shared shared, CancellationToken ct)
    {
        var (tenant, now, actor, roles, scopes) = shared;
        var activity = (await references.ListAsync("field-activity-types", null, ct)).Single(a => a.Code == flow.ActivityCode);
        var existing = await db.WorkflowDefinitions.SingleOrDefaultAsync(d => d.DefinitionKey == flow.Key, ct);
        var main = existing ?? await DefinitionAsync(tenant, flow.Key, flow.NameEn, flow.NameAr, now, ct);
        var created = existing is null || !await db.WorkflowVersions.AnyAsync(v => v.WorkflowDefinitionId == main.Id && v.Status == WorkflowVersionStatus.Published, ct);

        var mainNodes = new List<XElement> { Node("start", "Start", "Start", null, 0) };
        var taskTypeMoreInfo = new Dictionary<string, MoreInfoLayout>();
        var order = 1;
        foreach (var task in flow.Tasks)
        {
            var taskForms = new List<FormDefinition>();
            foreach (var step in task.Steps)
                taskForms.Add(await FormAsync(step.FormCode, step.FormEn, step.FormAr, now, flow.ActivityCode, ct, step.Fields));
            var type = await TaskTypeAsync(task.TypeCode, task.TypeEn, task.TypeAr, now, ct, [.. taskForms.Select(f => f.Id)]);
            var child = await DefinitionAsync(tenant, task.ChildKey, task.ChildEn, task.ChildAr, now, ct);

            var childSettings = new WorkflowWorkspaceDefinition(WorkflowWorkspaceDefinition.ChildKind, DesignerVersion: 3)
            {
                SchemaVersion = 2,
                OrganizationScopes = scopes,
                TaskTypeId = type.Id,
                ParentDefinitionId = main.Id,
                ParentNodeKey = task.Node,
                // The Task Type becomes In Progress with its first step and Completed with its last.
                BusinessStatusRules = Rules((TransitionKey("start", task.Steps[0].Key), new { taskTypeStatusCode = "IN_PROGRESS" }),
                    (TransitionKey(task.Steps[^1].Key, "end"), new { taskTypeStatusCode = "COMPLETED" }))
            };
            var childNodes = new List<XElement> { Node("start", "Start", "Start", null, 0) };
            for (var i = 0; i < task.Steps.Length; i++)
                childNodes.Add(Step(task.Steps[i], taskForms[i], flow.ActivityCode, type.Id, i == 0 ? task.Steps[i].Key : task.Steps[i - 1].Key, i + 1, roles));
            childNodes.Add(Node("end", "End", task.TypeEn + " complete", null, task.Steps.Length + 1));
            // More Info points at the child version itself, so its identity is known only once the draft exists.
            var childVersion = await PublishAsync(child, version => version is not Guid id ? childSettings : childSettings with
            {
                MoreInfo = JsonSerializer.SerializeToElement(TaskMoreInfo(task, taskForms, child.Id, id), IntegrationJson.Options)
            }, childNodes,
                Chain(["start", .. task.Steps.Select(s => s.Key), "end"]), actor, ct);
            taskTypeMoreInfo[task.Node] = TaskTypeMoreInfo(task, taskForms, child.Id, childVersion);

            mainNodes.Add(Node(task.Node, "MainActivity", $"{order} {task.TypeEn}", new
            {
                taskTypeId = type.Id,
                departmentCode = DepartmentCode,
                fieldActivityCode = flow.ActivityCode,
                definitionKey = child.DefinitionKey,
                versionId = childVersion,
                outputMappings = new { },
                // Entering the Task Type puts the Activity In Progress and the Task Type Pending.
                activityStatusCode = "IN_PROGRESS",
                taskTypeStatusCode = "PENDING"
            }, order));
            order++;
        }
        mainNodes.Add(Node("end", "End", flow.NameEn + " complete", null, order));

        var mainSettings = new WorkflowWorkspaceDefinition(WorkflowWorkspaceDefinition.MainKind, DesignerVersion: 3)
        {
            SchemaVersion = 2,
            OrganizationScopes = scopes,
            FieldActivityTypeId = activity.Id,
            DepartmentCode = activity.ParentCode,
            FieldActivityCode = flow.ActivityCode,
            // A new request is New; finishing the last Task Type completes the Activity.
            ActivityStatusCode = "NEW",
            BusinessStatusRules = Rules((TransitionKey(flow.Tasks[^1].Node, "end"), new { activityStatusCode = "COMPLETED" })),
            // What the request page shows for each visited Task Type.
            TaskTypeMoreInfo = JsonSerializer.SerializeToElement(taskTypeMoreInfo, IntegrationJson.Options)
        };
        var mainVersion = await PublishAsync(main, _ => mainSettings, mainNodes,
            Chain(["start", .. flow.Tasks.Select(t => t.Node), "end"]), actor, ct);
        return (main, mainVersion, created);
    }

    /// <summary>Takes the request's open step as the actor and completes it with sample answers, up to the given number of steps.</summary>
    private async Task AdvanceAsync(Guid instanceId, FlowSpec flow, Guid actor, int stepsToComplete, CancellationToken ct)
    {
        var tenant = currentTenant.OrganizationId;
        for (var done = 0; done < stepsToComplete; done++)
        {
            var item = await db.WorkItems.AsNoTracking().Where(w => w.Status == WorkItemStatus.Pending && db.WorkflowInstances.Any(i => i.Id == w.WorkflowInstanceId && (i.Id == instanceId || i.ParentInstanceId == instanceId)))
                .OrderBy(w => w.CreatedAt).FirstOrDefaultAsync(ct);
            if (item is null) return;
            var node = await db.ActivityInstances.AsNoTracking().Where(a => a.Id == item.ActivityInstanceId).Select(a => a.ActivityNodeKey).SingleAsync(ct);
            var step = flow.Tasks.SelectMany(t => t.Steps).FirstOrDefault(s => s.Key == node);
            if (step is null) return;
            var claimed = await sender.Send(new ClaimWorkItemCommand(item.Id, actor, tenant), ct);
            if (claimed.IsFailure) throw new InvalidOperationException($"Sample request: {claimed.Error.Message}");
            var values = step.Fields.ToDictionary(f => f.Key, f => JsonSerializer.SerializeToElement(SampleAnswer(f, instanceId)));
            var completed = await sender.Send(new CompleteWorkItemCommand(item.Id, actor, tenant, "APPROVE", FormValues: values, FormVisitId: claimed.Value.FormVisitId), ct);
            if (completed.IsFailure) throw new InvalidOperationException($"Sample request, {step.Name}: {completed.Error.Message}");
        }
    }

    private static object SampleAnswer(Field field, Guid seed)
    {
        var n = Math.Abs(seed.GetHashCode());
        return field.Type switch
        {
            "yes_no" => true,
            "numeric" => 10 + n % 90,
            "date" => DateTime.UtcNow.AddDays(3).ToString("yyyy-MM-dd"),
            "single_choice" => field.Choices![0].Value,
            "memo" => "Recorded during the demo walkthrough.",
            _ => field.Key switch
            {
                "customer_name" => "Mohammed Al-Harbi",
                "account_number" => "AC-" + (100000 + n % 900000),
                "meter_number" or "new_meter_number" => "MT-" + (10000 + n % 90000),
                "crew_name" or "contractor" => "Crew A",
                "repair_reference" => "RJ-" + (1000 + n % 9000),
                _ => field.LabelEn
            }
        };
    }

    private static SourceReference FormSource(Guid definition, Guid version, StepSpec step, FormDefinition form, string field) =>
        new(definition, version, step.Key, "FormField", field, FormStepId: step.Key + "-form", FormId: form.Id, FormVersion: form.CurrentVersionNo);

    private static MoreInfoField InfoField(string id, string en, string ar, SourceReference source) => new(id, en, ar, source);

    /// <summary>
    /// The Task More Info on a task: one section per step before the last, showing what earlier steps recorded
    /// (a few short answers each; the long note only when a form has nothing else).
    /// </summary>
    private static MoreInfoLayout TaskMoreInfo(TaskSpec task, List<FormDefinition> forms, Guid definition, Guid version)
    {
        var sections = new List<MoreInfoSection>();
        for (var i = 0; i < task.Steps.Length - 1; i++)
        {
            var step = task.Steps[i];
            var shown = step.Fields.Where(f => f.Type != "memo").Take(4).ToList();
            if (shown.Count == 0) shown = [.. step.Fields.Take(1)];
            sections.Add(new MoreInfoSection("step-" + step.Key, step.FormEn, step.FormAr,
                [.. shown.Select(f => InfoField(step.Key + "-" + f.Key, f.LabelEn, f.LabelAr, FormSource(definition, version, step, forms[i], f.Key)))]));
        }
        return new MoreInfoLayout(sections);
    }

    /// <summary>
    /// The Task Type More Info on the request: the main answer of every step plus each step's status, read from the
    /// child version, so a finished Task Type keeps its values.
    /// </summary>
    private static MoreInfoLayout TaskTypeMoreInfo(TaskSpec task, List<FormDefinition> forms, Guid definition, Guid version)
    {
        var answers = new List<MoreInfoField>();
        var statuses = new List<MoreInfoField>();
        for (var i = 0; i < task.Steps.Length; i++)
        {
            var step = task.Steps[i];
            var main = step.Fields.FirstOrDefault(f => f.Type != "memo") ?? step.Fields[0];
            answers.Add(InfoField("answer-" + step.Key, main.LabelEn, main.LabelAr, FormSource(definition, version, step, forms[i], main.Key)));
            statuses.Add(InfoField("status-" + step.Key, step.Name, step.FormAr,
                new(definition, version, step.Key, "StepMetadata", "Status")));
        }
        return new MoreInfoLayout(
        [
            new MoreInfoSection("answers", task.TypeEn + " — key answers", task.TypeAr + " — أهم الإجابات", answers),
            new MoreInfoSection("progress", task.TypeEn + " — step status", task.TypeAr + " — حالة الخطوات", statuses)
        ]);
    }

    private static XElement Step(StepSpec step, FormDefinition form, string activityCode, Guid taskTypeId, string reworkTo, int order, Guid[] roles) =>
        Node(step.Key, "UserTask", step.Name, new
        {
            taskTypeId,
            departmentCode = DepartmentCode,
            fieldActivityCode = activityCode,
            rejectTargetNodeKey = reworkTo,
            instructionsEn = step.InstructionsEn,
            instructionsAr = step.InstructionsAr,
            outputMappingJson = "{}",
            // Each step is Ready when it opens.
            stepStatusCode = "READY",
            formSteps = new[]
            {
                new
                {
                    id = step.Key + "-form",
                    formId = form.Id,
                    versionNo = form.CurrentVersionNo,
                    name = form.NameEn,
                    rules = step.EarlyEnd is null ? [] : new object[]
                    {
                        new
                        {
                            id = step.EarlyEnd.RuleId,
                            name = step.EarlyEnd.Name,
                            when = new { match = "All", conditions = new[] { new { field = step.EarlyEnd.Field, @operator = "equal", value = false } }, groups = Array.Empty<object>() },
                            destination = new { kind = "Activity", target = "end" }
                        }
                    },
                    otherwise = new { kind = "Next" }
                }
            }
        }, order, roles);

    private static string TransitionKey(string from, string to) => from + "-" + to;

    private static JsonElement Rules(params (string Key, object Effect)[] transitions) =>
        JsonSerializer.SerializeToElement(new { schemaVersion = 1, transitions = transitions.ToDictionary(t => t.Key, t => t.Effect) }, IntegrationJson.Options);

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
    /// activity types, and one elsewhere so the eligible-team list visibly leaves it out. Each crew signs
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
                Scopes = [new OrgScopeAssignmentDto { Level = OrgLevels.Cbu, Code = crew.Cbu, DepartmentCodes = [DepartmentCode], ActivityTypeCodes = [.. Flows.Select(f => f.ActivityCode)] }],
            }, ct);
            if (created.IsFailure) throw new InvalidOperationException($"{crew.Name}: {created.Error.Message}");
            made.Add(crew.Code);
        }
        return made;
    }

    /// <summary>The demo crews' sign-in password, for local demonstrations only.</summary>
    public const string DemoCrewPassword = "FieldCrew1!";

    private async Task<FormDefinition> FormAsync(string code, string nameEn, string nameAr, DateTime now, string activityCode, CancellationToken ct, params Field[] fields)
    {
        var form = await forms.FormDefinitions.SingleOrDefaultAsync(f => f.Code == code, ct);
        if (form is null)
        {
            form = FormDefinition.Create(code, nameEn, nameAr, "GENERAL", DepartmentCode, activityCode, By, now);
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
    private async Task<Guid> PublishAsync(WorkflowDefinition definition, Func<Guid?, WorkflowWorkspaceDefinition> settingsFor, List<XElement> nodes, List<XElement> edges, Guid actor, CancellationToken ct)
    {
        var published = await db.WorkflowVersions.Where(v => v.WorkflowDefinitionId == definition.Id && v.Status == WorkflowVersionStatus.Published)
            .OrderByDescending(v => v.VersionNumber).FirstOrDefaultAsync(ct);
        if (published is not null) return published.Id;
        var draft = await db.WorkflowVersions.Where(v => v.WorkflowDefinitionId == definition.Id && v.Status == WorkflowVersionStatus.Draft)
            .OrderByDescending(v => v.VersionNumber).FirstOrDefaultAsync(ct);
        if (draft is null)
        {
            var createdDraft = await sender.Send(new CreateWorkflowDraftCommand(definition.Id, actor), ct);
            if (createdDraft.IsFailure) throw new InvalidOperationException(createdDraft.Error.Message);
            draft = (await db.WorkflowVersions.FindAsync([createdDraft.Value.Id], ct))!;
        }
        // A draft is checked against its stored design, so More Info that points at the draft itself needs a second save.
        foreach (var pass in new Guid?[] { null, draft.Id })
        {
            var xml = new XElement(Ns + "Workflow", new XAttribute("workspaceJson", Json(settingsFor(pass))), new XElement(Ns + "Activities", nodes), new XElement(Ns + "Transitions", edges));
            var saved = await sender.Send(new SaveWorkflowDraftXmlCommand(draft.Id, xml.ToString()), ct);
            if (saved.IsFailure) throw new InvalidOperationException($"{definition.Name}: {saved.Error.Message}");
        }
        var result = await sender.Send(new PublishWorkflowVersionCommand(draft.Id, actor), ct);
        if (result.IsFailure) throw new InvalidOperationException($"{definition.Name}: {result.Error.Code}: {result.Error.Message}");
        return draft.Id;
    }

    private static XElement Node(string key, string type, string name, object? config, int order, Guid[]? roles = null)
    {
        var element = new XElement(Ns + "Activity", new XAttribute("nodeKey", key), new XAttribute("type", type), new XAttribute("name", name),
            new XAttribute("positionX", 240), new XAttribute("positionY", 40 + 150 * order),
            config is null ? null : new XAttribute("configurationJson", roles is null ? Json(config) : DemoRoles.Configure(Json(config), roles)));
        // Each step offers Accept and a Reject that needs a comment and returns to its rework step.
        if (roles is not null) element.Add(new XElement(Ns + "Outcomes",
            new XElement(Ns + "Outcome", new XAttribute("key", "APPROVE"), new XAttribute("name", "Accept"), new XAttribute("isDefault", true)),
            new XElement(Ns + "Outcome", new XAttribute("key", "REJECT"), new XAttribute("name", "Reject"), new XAttribute("requiresComment", true))));
        return element;
    }

    private static XElement Edge(string from, string to) => new(Ns + "Transition",
        new XAttribute("key", TransitionKey(from, to)), new XAttribute("from", from), new XAttribute("to", to), new XAttribute("priority", 0));

    private static List<XElement> Chain(string[] keys) => keys.Zip(keys.Skip(1), (from, to) => Edge(from, to)).ToList();
}
