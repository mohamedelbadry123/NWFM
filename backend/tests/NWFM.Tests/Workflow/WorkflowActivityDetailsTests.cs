namespace NWFM.Tests.Modules.Workflow;

using FluentAssertions;
using global::Workflow.Application.Abstractions;
using global::Workflow.Application.DTOs;
using global::Workflow.Application.Workspace;
using global::Workflow.Domain.Entities;
using global::Workflow.Domain.Enums;
using global::Workflow.Infrastructure.Persistence;
using global::Workflow.Infrastructure.Persistence.Repositories;
using global::Workflow.Infrastructure.Services;
using Microsoft.EntityFrameworkCore;
using Moq;
using NWFM.Shared.Abstractions;
using NWFM.Shared.Integration.Organization;
using NWFM.Shared.Organization;
using NWFM.Shared.Results;

/// <summary>
/// The field activity reads behind <c>GET api/workflow/activities/{id}</c> and <c>.../current-task-type</c>: only a
/// covered root is readable, a Task Type visit owns only the steps started for it, and what is current comes from the
/// executions, so none, one and several current Task Types each read as such.
/// </summary>
public sealed class WorkflowActivityDetailsTests : IDisposable
{
    private static readonly OrgHierarchy Hierarchy = OrgHierarchy.Build([("R1", "CC"), ("R2", "CC")], [("C1", "R1"), ("C2", "R2")], []);
    private static readonly OrgLocation Place = new("CC", "R1", "C1");
    private static readonly ActivityDetailAccess Operator = new(MayAct: true, MayManage: true);

    private readonly Guid _org = Guid.NewGuid();
    private readonly DateTime _now = DateTime.UtcNow.AddHours(-1);
    private readonly DbContextOptions<WorkflowDbContext> _options;
    private readonly WorkflowDbContext _db;
    private Guid _group;
    private readonly Guid _member = Guid.NewGuid();
    private readonly Guid _installType = Guid.NewGuid();
    private readonly Mock<IWorkItemMoreInfo> _moreInfo = new();

    private Guid _mainVersion;
    private Guid _childVersion;

    public WorkflowActivityDetailsTests()
    {
        _options = new DbContextOptionsBuilder<WorkflowDbContext>().UseInMemoryDatabase("ActivityDetails_" + Guid.NewGuid()).Options;
        _db = new WorkflowDbContext(_options, new Tenant(_org));
        SeedDesign();
    }

    public void Dispose() => _db.Dispose();

    [Fact]
    public async Task SingleCurrentTaskType_OwnsOnlyThisVisitsSteps_IncludingCalledSubWorkflows()
    {
        var root = Root();
        var firstVisit = Execution(root, "install", "Install meter", ActivityType.MainActivity, completedAfter: 10);
        var firstChild = Child(root, firstVisit);
        var oldStep = Execution(firstChild, "verify", "Verify site", ActivityType.UserTask, completedAfter: 5);
        Task(firstChild, oldStep, completed: true);
        var visit = Execution(root, "install", "Install meter", ActivityType.MainActivity, startedAfter: 20);
        var child = Child(root, visit);
        var step = Execution(child, "verify", "Verify site", ActivityType.UserTask, startedAfter: 21);
        var open = Task(child, step);
        var call = Execution(child, "call", "Inspection", ActivityType.CallActivity, startedAfter: 22);
        var called = Child(child, call);
        var nested = Execution(called, "inspect", "Inspect", ActivityType.UserTask, startedAfter: 23);
        Task(called, nested);
        await _db.SaveChangesAsync();
        var panel = new TaskTypeMoreInfoDto(_installType, visit.Id, "Install meter", "Active", [], "install", "Active", _now, null);
        _moreInfo.Setup(m => m.ReadTaskTypeAsync(_org, root.Id, visit.Id, _member, It.IsAny<CancellationToken>())).ReturnsAsync(Result.Success(panel));

        var overview = (await Details().OverviewAsync(root.Id, Operator, default)).Value;
        overview.CurrentState.Should().Be(ActivityCurrentStates.Single);
        overview.TaskTypes.Select(t => (t.ExecutionId, t.Visit, t.IsCurrent, t.TaskTypeId))
            .Should().Equal((firstVisit.Id, 1, false, _installType), (visit.Id, 2, true, _installType));
        overview.Activity.Reference.Should().Be("REF-7");
        overview.Activity.StartedByName.Should().Be("Field Operator");
        overview.Activity.Editable.Should().BeTrue();
        overview.Map.CurrentNodeKeys.Should().Equal("install");
        overview.Map.Nodes.Single(n => n.NodeKey == "close").Future.Should().Be("Possible");

        var current = (await Details().CurrentTaskTypeAsync(root.Id, _member, Operator, default)).Value;
        current.CurrentState.Should().Be(ActivityCurrentStates.Single);
        current.Activity.Should().BeEquivalentTo(overview.Activity);
        current.ActivitySteps.Should().BeEmpty();
        var type = current.CurrentTaskType!;
        type.Visit.ExecutionId.Should().Be(visit.Id);
        type.MoreInfo.Should().Be(panel);
        type.Steps.Select(s => (s.StepExecutionId, s.Nested)).Should().Equal((step.Id, false), (nested.Id, true));
        type.Steps.Should().NotContain(s => s.StepExecutionId == oldStep.Id, "the first visit's step is not smeared into the rework");
        var task = type.Steps[0].Tasks.Should().ContainSingle().Subject;
        task.Task.Id.Should().Be(open.Id);
        task.CanAct.Should().BeTrue();
        task.AssignedTo.Should().Be("Field crew");
        type.Steps[1].ExecutionName.Should().Be("Inspection workflow");
    }

    [Fact]
    public async Task ParallelCurrentTaskTypes_ReadAsMultiple_WithoutPickingOne()
    {
        var root = Root();
        var install = Execution(root, "install", "Install meter", ActivityType.MainActivity);
        var review = Execution(root, "review", "Review", ActivityType.MainActivity, startedAfter: 1);
        Execution(root, "fork", "Fork", ActivityType.ParallelGateway);
        var child = Child(root, install);
        Task(child, Execution(child, "verify", "Verify site", ActivityType.UserTask, startedAfter: 2));
        await _db.SaveChangesAsync();

        var overview = (await Details().OverviewAsync(root.Id, Operator, default)).Value;
        overview.CurrentState.Should().Be(ActivityCurrentStates.Multiple);
        overview.TaskTypes.Where(t => t.IsCurrent).Select(t => t.ExecutionId).Should().Equal(install.Id, review.Id);
        overview.Map.CurrentNodeKeys.Should().BeEquivalentTo("install", "review");

        var current = (await Details().CurrentTaskTypeAsync(root.Id, _member, Operator, default)).Value;
        current.CurrentState.Should().Be(ActivityCurrentStates.Multiple);
        current.CurrentTaskType.Should().BeNull();
        current.ActivitySteps.Should().BeEmpty();
        _moreInfo.VerifyNoOtherCalls();
    }

    [Fact]
    public async Task AGridRowsTask_ReadsItsOwnStepAndForm_EvenWithParallelTaskTypes()
    {
        var root = Root();
        var install = Execution(root, "install", "Install meter", ActivityType.MainActivity);
        var review = Execution(root, "review", "Review", ActivityType.MainActivity, startedAfter: 1);
        var installChild = Child(root, install);
        var reviewChild = Child(root, review);
        Task(installChild, Execution(installChild, "verify", "Verify site", ActivityType.UserTask, startedAfter: 2));
        var reviewStep = Execution(reviewChild, "inspect", "Inspect", ActivityType.UserTask, startedAfter: 3);
        Task(reviewChild, reviewStep);
        var clicked = Task(reviewChild, reviewStep);
        var elsewhere = Root(new OrgLocation("CC", "R2", "C2"));
        var hidden = Task(elsewhere, Execution(elsewhere, "approve", "Approve", ActivityType.UserTask));
        await _db.SaveChangesAsync();

        var step = (await Details().TaskAsync(clicked.Id, _member, Operator, default)).Value;

        step.StepExecutionId.Should().Be(reviewStep.Id);
        step.Name.Should().Be("Inspect");
        step.Tasks.Should().ContainSingle("only the clicked task, never a sibling of the same step")
            .Which.Should().Match<ActivityStepTaskDto>(t => t.Task.Id == clicked.Id && t.CanAct);
        (await Details().TaskAsync(clicked.Id, _member, new(MayAct: false, MayManage: false), default)).Value
            .Tasks.Single().Should().Match<ActivityStepTaskDto>(t => !t.CanAct && t.DisabledReason!.Contains("cannot perform task actions"));
        var covering = Details(OrgScopeSet.FromRows([new OrgScopeRow(OrgLevels.Cbu, "R1", null)], Hierarchy));
        (await covering.TaskAsync(hidden.Id, _member, Operator, default)).Error.Should().Be(WorkflowActivityDetails.NotFound);
        (await covering.TaskAsync(Guid.NewGuid(), _member, Operator, default)).Error.Should().Be(WorkflowActivityDetails.NotFound);
        (await Details().CurrentTaskTypeAsync(root.Id, _member, Operator, default)).Value.CurrentTaskType
            .Should().BeNull("the task read does not populate the Task Type panel");
    }

    [Fact]
    public async Task AGridRowsTask_InAChildRunOutOfCoverage_ReadsAsNotFound_EvenWithTheRootVisible()
    {
        var root = Root();
        var install = Execution(root, "install", "Install meter", ActivityType.MainActivity);
        var covered = Child(root, install);
        var visibleStep = Execution(covered, "verify", "Verify site", ActivityType.UserTask, startedAfter: 1);
        var visible = Task(covered, visibleStep);
        var outside = Child(root, install);
        outside.SetExecutionContext(new OrgLocation("CC", "R2", "C2"), false);
        var hiddenStep = Execution(outside, "verify", "Verify site", ActivityType.UserTask, startedAfter: 2);
        var hidden = Task(outside, hiddenStep);
        await _db.SaveChangesAsync();
        _moreInfo.Setup(m => m.ReadTaskTypeAsync(_org, root.Id, install.Id, _member, It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result.Failure<TaskTypeMoreInfoDto>(new Error("Workflow.TaskType.NotFound", "hidden")));
        var covering = Details(OrgScopeSet.FromRows([new OrgScopeRow(OrgLevels.Cbu, "R1", null)], Hierarchy));

        (await covering.TaskAsync(hidden.Id, _member, Operator, default)).Error.Should().Be(WorkflowActivityDetails.NotFound);
        (await covering.TaskAsync(visible.Id, _member, new(MayAct: false, MayManage: false), default)).Value
            .Tasks.Should().ContainSingle("a preview needs only read coverage, not action permission");

        var steps = (await covering.CurrentTaskTypeAsync(root.Id, _member, Operator, default)).Value.CurrentTaskType!.Steps;
        steps.Select(s => s.StepExecutionId).Should().Equal([visibleStep.Id],
            "the Task Type preload keeps the covered sibling but never materializes the uncovered run's step");
        steps.SelectMany(s => s.Tasks).Select(t => t.Task.Id).Should().Equal([visible.Id], "the protected task's form is not preloaded");
        steps.Should().NotContain(s => s.StepExecutionId == hiddenStep.Id);
        steps.SelectMany(s => s.Tasks).Should().NotContain(t => t.Task.Id == hidden.Id);
    }

    [Fact]
    public async Task NoCurrentTaskType_ReadsAsNone_AndTheRootsOwnStepsStayTheActivitys()
    {
        var finished = Root();
        Execution(finished, "install", "Install meter", ActivityType.MainActivity, completedAfter: 5);
        finished.Complete(_now.AddMinutes(6));
        var legacy = Root();
        var rootStep = Execution(legacy, "approve", "Approve", ActivityType.UserTask);
        var rootTask = Task(legacy, rootStep);
        await _db.SaveChangesAsync();

        var done = (await Details().CurrentTaskTypeAsync(finished.Id, _member, Operator, default)).Value;
        done.CurrentState.Should().Be(ActivityCurrentStates.None);
        done.CurrentTaskType.Should().BeNull();
        done.Activity.Editable.Should().BeFalse("a completed request is not edited");
        (await Details().OverviewAsync(finished.Id, Operator, default)).Value.TaskTypes.Should().ContainSingle(t => !t.IsCurrent);

        var current = (await Details().CurrentTaskTypeAsync(legacy.Id, _member, Operator, default)).Value;
        current.CurrentState.Should().Be(ActivityCurrentStates.None);
        current.CurrentTaskType.Should().BeNull();
        current.ActivitySteps.Should().ContainSingle().Which.Tasks.Single().Task.Id.Should().Be(rootTask.Id);
    }

    [Fact]
    public async Task OnlyACoveredRootOfThisTenant_IsReadable()
    {
        var root = Root();
        var visit = Execution(root, "install", "Install meter", ActivityType.MainActivity);
        var child = Child(root, visit);
        var elsewhere = Root(new OrgLocation("CC", "R2", "C2"));
        await _db.SaveChangesAsync();
        var otherTenant = Guid.NewGuid();
        var foreign = WorkflowInstance.Start(otherTenant, Guid.NewGuid(), _mainVersion, "foreign", "foreign", "install", _now);
        foreign.SetExecutionContext(Place, false);
        await using (var other = new WorkflowDbContext(_options, new Tenant(otherTenant)))
        {
            other.WorkflowInstances.Add(foreign);
            await other.SaveChangesAsync();
        }
        var covering = Details(OrgScopeSet.FromRows([new OrgScopeRow(OrgLevels.Cbu, "R1", null)], Hierarchy));

        (await covering.OverviewAsync(root.Id, Operator, default)).IsSuccess.Should().BeTrue();
        foreach (var id in new[] { child.Id, elsewhere.Id, foreign.Id, Guid.NewGuid() })
        {
            (await covering.OverviewAsync(id, Operator, default)).Error.Should().Be(WorkflowActivityDetails.NotFound);
            (await covering.CurrentTaskTypeAsync(id, _member, Operator, default)).Error.Should().Be(WorkflowActivityDetails.NotFound);
        }
    }

    [Fact]
    public async Task AFollowerWithoutTaskOrManagePermissions_SeesTheWorkButCannotActOrEdit()
    {
        var root = Root();
        var visit = Execution(root, "install", "Install meter", ActivityType.MainActivity);
        var child = Child(root, visit);
        Task(child, Execution(child, "verify", "Verify site", ActivityType.UserTask, startedAfter: 1));
        await _db.SaveChangesAsync();
        _moreInfo.Setup(m => m.ReadTaskTypeAsync(_org, root.Id, visit.Id, It.IsAny<Guid>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result.Failure<TaskTypeMoreInfoDto>(new Error("Workflow.TaskType.NotFound", "hidden")));

        var current = (await Details().CurrentTaskTypeAsync(root.Id, _member, new(MayAct: false, MayManage: false), default)).Value;

        current.Activity.Editable.Should().BeFalse();
        current.CurrentTaskType!.MoreInfo.Should().BeNull("More Info hidden from the caller is left out, not shown stale");
        var task = current.CurrentTaskType.Steps.Single().Tasks.Single();
        task.CanAct.Should().BeFalse();
        task.DisabledReason.Should().Contain("cannot perform task actions");

        var outsider = (await Details().CurrentTaskTypeAsync(root.Id, Guid.NewGuid(), Operator, default)).Value;
        outsider.CurrentTaskType!.Steps.Single().Tasks.Single().Should().Match<ActivityStepTaskDto>(t => !t.CanAct
            && t.DisabledReason == "Assigned to other roles or a group.");
    }

    private WorkflowActivityDetails Details(OrgScopeSet? scope = null)
    {
        var scopes = new Mock<IOrgScopeProvider>();
        scopes.Setup(s => s.GetCurrentUserScopeAsync(It.IsAny<CancellationToken>())).ReturnsAsync(scope ?? OrgScopeSet.Unrestricted());
        var directory = new Mock<IOrgDirectory>();
        directory.Setup(d => d.GetUnitNamesAsync(It.IsAny<string>(), It.IsAny<IReadOnlyCollection<string>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Dictionary<string, OrgUnitName>());
        var groups = new Mock<IWorkflowGroupDirectory>();
        groups.Setup(g => g.IsMemberAsync(_org, _group, _member, It.IsAny<CancellationToken>())).ReturnsAsync(true);
        var assembler = new Mock<IWorkItemDtoAssembler>();
        assembler.Setup(a => a.ToDtoAsync(It.IsAny<WorkItem>(), true, It.IsAny<CancellationToken>()))
            .ReturnsAsync((WorkItem w, bool _, CancellationToken _) => new WorkItemDto(w.Id, w.WorkflowInstanceId, w.ActivityInstanceId,
                w.OrganizationId, w.AssignmentGroupId, null, w.ClaimedByUserId, w.ClaimedAt, w.CompletedByUserId, w.CompletedAt, w.DueAt,
                w.Status, w.ActionTaken, w.CommentText, w.CreatedAt, w.CreatedAt));
        return new WorkflowActivityDetails(_db, new Tenant(_org), scopes.Object, directory.Object, new WorkflowVersionRepository(_db),
            assembler.Object, groups.Object, _moreInfo.Object);
    }

    private void SeedDesign()
    {
        var child = WorkflowDefinition.Create(_org, "install-child", "Install child", _now);
        var childVersion = WorkflowVersion.CreateDraft(child.Id, 1, Guid.NewGuid(), _now);
        childVersion.SetWorkspace("""{"kind":"Child","designerVersion":3}"""); childVersion.Publish(Guid.NewGuid(), _now);
        var inspection = WorkflowDefinition.Create(_org, "inspection", "Inspection workflow", _now);
        var inspectionVersion = WorkflowVersion.CreateDraft(inspection.Id, 1, Guid.NewGuid(), _now);
        inspectionVersion.Publish(Guid.NewGuid(), _now);
        _db.ActivityDefinitions.AddRange(
            ActivityDefinition.Create(childVersion.Id, "verify", ActivityType.UserTask, "Verify site", _now),
            ActivityDefinition.Create(childVersion.Id, "call", ActivityType.CallActivity, "Inspection", _now),
            ActivityDefinition.Create(inspectionVersion.Id, "inspect", ActivityType.UserTask, "Inspect", _now));

        var main = WorkflowDefinition.Create(_org, "leak-repair", "Leak repair", _now, nameAr: "Ø¥ØµÙ„Ø§Ø­ Ø§Ù„ØªØ³Ø±Ø¨");
        var version = WorkflowVersion.CreateDraft(main.Id, 1, Guid.NewGuid(), _now);
        version.SetWorkspace("""{"kind":"Main","designerVersion":3}"""); version.Publish(Guid.NewGuid(), _now);
        ActivityDefinition Node(string key, ActivityType type, string? config = null) =>
            ActivityDefinition.Create(version.Id, key, type, key, _now, configurationJson: config);
        var nodes = new[]
        {
            Node("start", ActivityType.Start), Node("fork", ActivityType.ParallelGateway),
            Node("install", ActivityType.MainActivity, $$"""{"taskTypeId":"{{_installType}}"}"""), Node("review", ActivityType.MainActivity),
            Node("join", ActivityType.JoinGateway), Node("decide", ActivityType.ExclusiveGateway), Node("close", ActivityType.MainActivity),
            Node("approve", ActivityType.UserTask), Node("end", ActivityType.End),
        };
        _db.ActivityDefinitions.AddRange(nodes);
        WorkflowTransition Edge(string from, string to, bool isDefault = false, string? condition = null) => WorkflowTransition.Create(version.Id,
            nodes.Single(n => n.NodeKey == from).Id, nodes.Single(n => n.NodeKey == to).Id, from + "-" + to, 0, _now, isDefault, condition);
        _db.WorkflowTransitions.AddRange(Edge("start", "fork"), Edge("fork", "install"), Edge("fork", "review"), Edge("install", "join"),
            Edge("review", "join"), Edge("join", "decide"), Edge("decide", "close", condition: "x == 1"), Edge("decide", "end", isDefault: true),
            Edge("close", "end"));
        _db.WorkflowDefinitions.AddRange(main, child, inspection);
        _db.WorkflowVersions.AddRange(version, childVersion, inspectionVersion);
        _db.AssignmentGroups.Add(WorkflowAssignmentGroupWithId());
        _db.Participants.Add(WorkflowParticipant.Create(_org, _starter, "Field Operator", "operator@example.test", _now));
        _db.SaveChanges();
        _mainVersion = version.Id;
        _childVersion = childVersion.Id;
        _versionsByChildKey["call"] = inspectionVersion.Id;
    }

    private readonly Guid _starter = Guid.NewGuid();
    private readonly Dictionary<string, Guid> _versionsByChildKey = [];

    private WorkflowAssignmentGroup WorkflowAssignmentGroupWithId()
    {
        var group = WorkflowAssignmentGroup.Create(_org, "CREW", "Field crew", AssignmentStrategy.Manual, _now);
        _group = group.Id;
        return group;
    }

    private WorkflowInstance Root(OrgLocation? location = null)
    {
        var root = WorkflowInstance.Start(_org, Guid.NewGuid(), _mainVersion, "root-" + Guid.NewGuid(), "case", "install", _now,
            correlationId: "REF-7", startedByUserId: _starter);
        root.SetExecutionContext(location ?? Place, false);
        _db.WorkflowInstances.Add(root);
        return root;
    }

    private WorkflowInstance Child(WorkflowInstance parent, ActivityInstance owner)
    {
        var version = owner.ActivityType == ActivityType.CallActivity ? _versionsByChildKey[owner.ActivityNodeKey] : _childVersion;
        var child = WorkflowInstance.Start(_org, Guid.NewGuid(), version, "child-" + Guid.NewGuid(), "case", "verify", owner.StartedAt,
            parentInstanceId: parent.Id, parentActivityNodeKey: owner.ActivityNodeKey);
        child.AttachParentActivity(owner.Id);
        child.SetExecutionContext(parent.Location, false);
        _db.WorkflowInstances.Add(child);
        return child;
    }

    private ActivityInstance Execution(WorkflowInstance instance, string key, string name, ActivityType type, int startedAfter = 0, int? completedAfter = null)
    {
        var row = ActivityInstance.Start(_org, instance.Id, key, type, name, _now.AddMinutes(startedAfter));
        if (completedAfter is int minutes) row.Complete(_now.AddMinutes(minutes));
        _db.ActivityInstances.Add(row);
        return row;
    }

    private WorkItem Task(WorkflowInstance instance, ActivityInstance execution, bool completed = false)
    {
        var item = WorkItem.Create(_org, instance.Id, execution.Id, _group, execution.StartedAt);
        if (completed) { item.Claim(_member, execution.StartedAt); item.Complete(_member, "APPROVE", execution.StartedAt); }
        _db.WorkItems.Add(item);
        return item;
    }

    private sealed class Tenant(Guid organizationId) : ICurrentTenant
    {
        public Guid OrganizationId => organizationId;
    }
}
