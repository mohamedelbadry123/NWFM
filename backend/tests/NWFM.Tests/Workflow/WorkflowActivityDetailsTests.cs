namespace NWFM.Tests.Modules.Workflow;

using System.Text.Json;
using FluentAssertions;
using global::Workflow.Application.Abstractions;
using global::Workflow.Application.DTOs;
using global::Workflow.Application.Integrations;
using global::Workflow.Application.Mapping;
using global::Workflow.Application.Workspace;
using global::Workflow.Domain.Entities;
using global::Workflow.Domain.Enums;
using global::Workflow.Infrastructure.Persistence;
using global::Workflow.Infrastructure.Persistence.Repositories;
using global::Workflow.Infrastructure.Services;
using Microsoft.EntityFrameworkCore;
using Moq;
using NWFM.Shared.Abstractions;
using NWFM.Shared.Integration.Forms;
using NWFM.Shared.Integration.Organization;
using NWFM.Shared.Integration.Workflow;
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

        var overview = (await Details().DetailsAsync(root.Id, _member, Operator, default)).Value;
        overview.CurrentState.Should().Be(ActivityCurrentStates.Single);
        overview.TaskTypes.Select(t => (t.Visit.ExecutionId, t.Visit.Visit, t.Visit.IsCurrent, t.Visit.TaskTypeId))
            .Should().Equal((firstVisit.Id, 1, false, _installType), (visit.Id, 2, true, _installType));
        overview.Activity.Reference.Should().Be("REF-7");
        overview.Activity.StartedByName.Should().Be("Field Operator");
        overview.Activity.Editable.Should().BeTrue();
        overview.Map.CurrentNodeKeys.Should().Equal("install");
        overview.Map.Nodes.Single(n => n.NodeKey == "close").Future.Should().Be("Possible");

        var current = (await Details().TaskTypeAsync(root.Id, ActivityTaskTypeSelector.Current, _member, Operator, default)).Value;
        current.CurrentState.Should().Be(ActivityCurrentStates.Single);
        current.CurrentTaskTypes.Select(v => v.ExecutionId).Should().Equal(visit.Id);
        current.Activity.Should().BeEquivalentTo(overview.Activity);
        current.Map.Should().BeEquivalentTo(overview.Map);
        current.ActivitySteps.Should().BeEmpty();
        var type = current.TaskType!;
        type.Visit.ExecutionId.Should().Be(visit.Id);
        type.MoreInfo.Should().Be(panel);
        // The stand-alone shape: the call step is listed too, so the nested run hangs under it.
        type.Steps.Select(s => (s.StepExecutionId, s.Nested, s.ParentStepExecutionId)).Should()
            .Equal((step.Id, false, (Guid?)null), (call.Id, false, null), (nested.Id, true, call.Id));
        type.Steps.Should().NotContain(s => s.StepExecutionId == oldStep.Id, "the first visit's step is not smeared into the rework");
        var task = type.Steps[0].Tasks.Should().ContainSingle().Subject;
        task.Task.Id.Should().Be(open.Id);
        task.CanAct.Should().BeTrue();
        task.AssignedTo.Should().Be("Field crew");
        type.Steps[2].ExecutionName.Should().Be("Inspection workflow");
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

        var current = (await Details().TaskTypeAsync(root.Id, ActivityTaskTypeSelector.Current, _member, Operator, default)).Value;
        current.CurrentState.Should().Be(ActivityCurrentStates.Multiple);
        current.TaskType.Should().BeNull();
        current.CurrentTaskTypes.Select(v => v.ExecutionId).Should().Equal(install.Id, review.Id);
        current.ActivitySteps.Should().BeEmpty();
        _moreInfo.VerifyNoOtherCalls();

        var overview = (await Details().DetailsAsync(root.Id, _member, Operator, default)).Value;
        overview.CurrentState.Should().Be(ActivityCurrentStates.Multiple);
        overview.TaskTypes.Where(t => t.Visit.IsCurrent).Select(t => t.Visit.ExecutionId).Should().Equal(install.Id, review.Id);
        overview.Map.CurrentNodeKeys.Should().BeEquivalentTo("install", "review");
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
        (await Details().TaskTypeAsync(root.Id, ActivityTaskTypeSelector.Current, _member, Operator, default)).Value.TaskType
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

        var steps = (await covering.TaskTypeAsync(root.Id, ActivityTaskTypeSelector.Current, _member, Operator, default)).Value.TaskType!.Steps;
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

        var done = (await Details().TaskTypeAsync(finished.Id, ActivityTaskTypeSelector.Current, _member, Operator, default)).Value;
        done.CurrentState.Should().Be(ActivityCurrentStates.None);
        done.TaskType.Should().BeNull();
        done.Activity.Editable.Should().BeFalse("a completed request is not edited");
        (await Details().DetailsAsync(finished.Id, _member, Operator, default)).Value.TaskTypes.Should().ContainSingle(t => !t.Visit.IsCurrent);

        var current = (await Details().TaskTypeAsync(legacy.Id, ActivityTaskTypeSelector.Current, _member, Operator, default)).Value;
        current.CurrentState.Should().Be(ActivityCurrentStates.None);
        current.TaskType.Should().BeNull();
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

        (await covering.DetailsAsync(root.Id, _member, Operator, default)).IsSuccess.Should().BeTrue();
        foreach (var id in new[] { child.Id, elsewhere.Id, foreign.Id, Guid.NewGuid() })
        {
            (await covering.DetailsAsync(id, _member, Operator, default)).Error.Should().Be(WorkflowActivityDetails.NotFound);
            (await covering.TaskTypeAsync(id, ActivityTaskTypeSelector.Current, _member, Operator, default)).Error.Should().Be(WorkflowActivityDetails.NotFound);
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

        var current = (await Details().TaskTypeAsync(root.Id, ActivityTaskTypeSelector.Current, _member, new(MayAct: false, MayManage: false), default)).Value;

        current.Activity.Editable.Should().BeFalse();
        current.TaskType!.MoreInfo.Should().BeNull("More Info hidden from the caller is left out, not shown stale");
        var task = current.TaskType!.Steps.Single().Tasks.Single();
        task.CanAct.Should().BeFalse();
        task.DisabledReason.Should().Contain("cannot perform task actions");

        var outsider = (await Details().TaskTypeAsync(root.Id, ActivityTaskTypeSelector.Current, Guid.NewGuid(), Operator, default)).Value;
        outsider.TaskType!.Steps.Single().Tasks.Single().Should().Match<ActivityStepTaskDto>(t => !t.CanAct
            && t.DisabledReason == "Assigned to other roles or a group.");
    }

    /// <summary>Install visited twice (rework), Review in parallel with the second, and a step the request owns.</summary>
    private sealed record Reworked(WorkflowInstance Root, ActivityInstance FirstVisit, ActivityInstance OldStep, WorkItem OldTask,
        ActivityInstance Visit, ActivityInstance Step, WorkItem Open, ActivityInstance Call, WorkflowInstance Called, ActivityInstance Nested,
        WorkItem NestedTask, ActivityInstance Review, ActivityInstance ReviewStep, WorkItem ReviewTask, ActivityInstance RootStep, WorkItem RootTask);

    private async Task<Reworked> SeedReworkAsync()
    {
        var root = Root();
        var firstVisit = Execution(root, "install", "Install meter", ActivityType.MainActivity, completedAfter: 10);
        var firstChild = Child(root, firstVisit);
        var oldStep = Execution(firstChild, "verify", "Verify site", ActivityType.UserTask, startedAfter: 1, completedAfter: 5);
        var oldTask = Task(firstChild, oldStep, completed: true);
        var rootStep = Execution(root, "approve", "Approve", ActivityType.UserTask, startedAfter: 11, completedAfter: 12);
        var rootTask = Task(root, rootStep, completed: true);
        var visit = Execution(root, "install", "Install meter", ActivityType.MainActivity, startedAfter: 20);
        var review = Execution(root, "review", "Review", ActivityType.MainActivity, startedAfter: 21);
        var child = Child(root, visit);
        var step = Execution(child, "verify", "Verify site", ActivityType.UserTask, startedAfter: 21);
        var open = Task(child, step);
        var call = Execution(child, "call", "Inspection", ActivityType.CallActivity, startedAfter: 22);
        var called = Child(child, call);
        var nested = Execution(called, "inspect", "Inspect", ActivityType.UserTask, startedAfter: 23);
        var nestedTask = Task(called, nested);
        var reviewChild = Child(root, review);
        var reviewStep = Execution(reviewChild, "verify", "Verify site", ActivityType.UserTask, startedAfter: 24);
        var reviewTask = Task(reviewChild, reviewStep);
        await _db.SaveChangesAsync();
        return new(root, firstVisit, oldStep, oldTask, visit, step, open, call, called, nested, nestedTask, review, reviewStep, reviewTask, rootStep, rootTask);
    }

    private TaskTypeMoreInfoDto Panel(ActivityInstance visit, string state) =>
        new(_installType, visit.Id, visit.Name, state, [], visit.ActivityNodeKey, visit.Status.ToString(), visit.StartedAt, visit.CompletedAt);

    [Fact]
    public async Task ActivityDetails_ExpandEveryVisit_CompletedRepeatedAndParallel_EachWithOnlyItsOwnStepsAndHierarchy()
    {
        var s = await SeedReworkAsync();
        _moreInfo.Setup(m => m.ReadInstanceTaskTypesAsync(_org, s.Root.Id, _member, It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result.Success<IReadOnlyList<TaskTypeMoreInfoDto>>([Panel(s.FirstVisit, "Historical"), Panel(s.Visit, "Active")]));

        var details = (await Details().DetailsAsync(s.Root.Id, _member, Operator, default)).Value;

        details.CurrentState.Should().Be(ActivityCurrentStates.Multiple);
        details.Map.CurrentNodeKeys.Should().BeEquivalentTo("install", "review");
        details.TaskTypes.Select(t => (t.Visit.ExecutionId, t.Visit.Visit, t.Visit.IsCurrent))
            .Should().Equal((s.FirstVisit.Id, 1, false), (s.Visit.Id, 2, true), (s.Review.Id, 1, true));
        var (first, second, review) = (details.TaskTypes[0], details.TaskTypes[1], details.TaskTypes[2]);

        first.Steps.Select(x => x.StepExecutionId).Should().Equal([s.OldStep.Id], "a completed visit keeps its own history");
        first.Steps[0].Tasks.Single().Task.Id.Should().Be(s.OldTask.Id);
        first.MoreInfo!.State.Should().Be("Historical");
        first.TaskType.Should().BeEquivalentTo(new ActivityTaskTypeInfoDto(_installType, "INSTALL", "Install meter", "Install (ar)", "Fit the meter", null, true));

        second.Steps.Select(x => (x.StepExecutionId, x.Type, x.ParentStepExecutionId, x.Depth, x.Nested)).Should().Equal(
            (s.Step.Id, "UserTask", (Guid?)null, 0, false), (s.Call.Id, "CallActivity", null, 0, false), (s.Nested.Id, "UserTask", s.Call.Id, 1, true));
        second.Steps.Single(x => x.StepExecutionId == s.Call.Id).Tasks.Should().BeEmpty();
        second.Steps.SelectMany(x => x.Tasks).Select(t => t.Task.Id).Should().Equal(s.Open.Id, s.NestedTask.Id);
        second.MoreInfo!.State.Should().Be("Active");

        review.Steps.Select(x => x.StepExecutionId).Should().Equal([s.ReviewStep.Id], "a parallel Task Type's step is its own");
        review.MoreInfo.Should().BeNull("the reader returned no panel for this visit");
        review.TaskType.Should().BeNull("its node names no Task Type");

        details.ActivitySteps.Select(x => x.StepExecutionId).Should().Equal([s.RootStep.Id], "the request's own steps, completed ones included");
        details.ActivitySteps[0].Tasks.Single().Task.Id.Should().Be(s.RootTask.Id);
        _moreInfo.Verify(m => m.ReadTaskTypeAsync(It.IsAny<Guid>(), It.IsAny<Guid>(), It.IsAny<Guid>(), It.IsAny<Guid>(), It.IsAny<CancellationToken>()),
            Times.Never, "the activity read asks for every panel at once");
    }

    [Fact]
    public async Task ASelectedVisit_ReadsOnlyThatVisit_InTheActivitysShape_AndNamesWhatIsCurrent()
    {
        var s = await SeedReworkAsync();
        _moreInfo.Setup(m => m.ReadInstanceTaskTypesAsync(_org, s.Root.Id, _member, It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result.Success<IReadOnlyList<TaskTypeMoreInfoDto>>([Panel(s.FirstVisit, "Historical"), Panel(s.Visit, "Active")]));
        _moreInfo.Setup(m => m.ReadTaskTypeAsync(_org, s.Root.Id, s.FirstVisit.Id, _member, It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result.Success(Panel(s.FirstVisit, "Historical")));
        _moreInfo.Setup(m => m.ReadTaskTypeAsync(_org, s.Root.Id, s.Visit.Id, _member, It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result.Success(Panel(s.Visit, "Active")));
        var all = (await Details().DetailsAsync(s.Root.Id, _member, Operator, default)).Value;

        var completed = (await Details().TaskTypeAsync(s.Root.Id, new(VisitId: s.FirstVisit.Id), _member, Operator, default)).Value;
        completed.TaskType!.Should().BeEquivalentTo(all.TaskTypes[0], "the selected read and the activity read describe a visit alike");
        completed.TaskType!.Visit.IsCurrent.Should().BeFalse();
        completed.CurrentTaskTypes.Select(v => v.ExecutionId).Should().Equal(s.Visit.Id, s.Review.Id);
        completed.CurrentState.Should().Be(ActivityCurrentStates.Multiple);
        completed.Map.CurrentNodeKeys.Should().BeEquivalentTo(new[] { "install", "review" }, "the map keeps the genuine current positions");
        completed.Activity.Should().BeEquivalentTo(all.Activity);

        var rework = (await Details().TaskTypeAsync(s.Root.Id, new(VisitId: s.Visit.Id), _member, Operator, default)).Value;
        rework.TaskType!.Should().BeEquivalentTo(all.TaskTypes[1]);
        rework.TaskType!.Steps.Should().NotContain(x => x.StepExecutionId == s.OldStep.Id);
    }

    [Fact]
    public async Task ASelectedVisit_MustBeAVisitedTaskTypeOfThatCoveredRoot()
    {
        var s = await SeedReworkAsync();
        var other = Root();
        var otherVisit = Execution(other, "install", "Install meter", ActivityType.MainActivity);
        var elsewhere = Root(new OrgLocation("CC", "R2", "C2"));
        var elsewhereVisit = Execution(elsewhere, "install", "Install meter", ActivityType.MainActivity);
        await _db.SaveChangesAsync();
        var covering = Details(OrgScopeSet.FromRows([new OrgScopeRow(OrgLevels.Cbu, "R1", null)], Hierarchy));

        (await covering.TaskTypeAsync(s.Root.Id, new(VisitId: s.FirstVisit.Id), _member, Operator, default)).IsSuccess.Should().BeTrue();
        foreach (var (root, execution) in new[] { (s.Root.Id, otherVisit.Id), (s.Root.Id, s.Step.Id), (s.Root.Id, s.RootStep.Id),
                     (s.Root.Id, Guid.NewGuid()), (s.Called.Id, s.Nested.Id), (elsewhere.Id, elsewhereVisit.Id) })
            (await covering.TaskTypeAsync(root, new(VisitId: execution), _member, Operator, default)).Error.Should().Be(WorkflowActivityDetails.NotFound);
        foreach (var id in new[] { s.Called.Id, elsewhere.Id, Guid.NewGuid() })
            (await covering.DetailsAsync(id, _member, Operator, default)).Error.Should().Be(WorkflowActivityDetails.NotFound);
    }

    [Fact]
    public async Task AGridRowsTask_OpensTheVisitOwningIt_ThroughNestedRunsAndRework_NeverByName()
    {
        var s = await SeedReworkAsync();
        var approval = Task(s.Root, s.Visit);
        var other = Root();
        var otherVisit = Execution(other, "install", "Install meter", ActivityType.MainActivity);
        var otherChild = Child(other, otherVisit);
        var otherTask = Task(otherChild, Execution(otherChild, "verify", "Verify site", ActivityType.UserTask));
        await _db.SaveChangesAsync();
        var details = Details();

        async Task<Guid> Owner(WorkItem item) =>
            (await details.TaskTypeAsync(s.Root.Id, new(WorkItemId: item.Id), _member, Operator, default)).Value.TaskType!.Visit.ExecutionId;
        (await Owner(s.OldTask)).Should().Be(s.FirstVisit.Id, "the same step in the rework belongs to the second visit, not this one");
        (await Owner(s.Open)).Should().Be(s.Visit.Id);
        (await Owner(s.NestedTask)).Should().Be(s.Visit.Id, "a step of a called run belongs to the visit that started the caller");
        (await Owner(s.ReviewTask)).Should().Be(s.Review.Id);
        (await Owner(approval)).Should().Be(s.Visit.Id, "a Task Type's own approval belongs to its visit");

        (await details.TaskTypeAsync(s.Root.Id, new(WorkItemId: s.RootTask.Id), _member, Operator, default)).Error
            .Should().Be(ActivityDetailErrors.NoTaskType);
        (await details.TaskTypeAsync(s.Root.Id, new(WorkItemId: otherTask.Id), _member, Operator, default)).Error
            .Should().Be(WorkflowActivityDetails.NotFound, "a task of another request is not resolved under this one");
        (await details.TaskTypeAsync(s.Root.Id, new(WorkItemId: Guid.NewGuid()), _member, Operator, default)).Error.Should().Be(WorkflowActivityDetails.NotFound);
    }

    [Fact]
    public async Task ActivityAndSelectedReads_KeepCoverageAndActionRules()
    {
        var root = Root();
        var visit = Execution(root, "install", "Install meter", ActivityType.MainActivity);
        var covered = Child(root, visit);
        var visibleStep = Execution(covered, "verify", "Verify site", ActivityType.UserTask, startedAfter: 1);
        var visible = Task(covered, visibleStep);
        var outside = Child(root, visit);
        outside.SetExecutionContext(new OrgLocation("CC", "R2", "C2"), false);
        var hidden = Task(outside, Execution(outside, "verify", "Verify site", ActivityType.UserTask, startedAfter: 2));
        await _db.SaveChangesAsync();
        _moreInfo.Setup(m => m.ReadInstanceTaskTypesAsync(_org, root.Id, It.IsAny<Guid>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result.Failure<IReadOnlyList<TaskTypeMoreInfoDto>>(new Error("Workflow.TaskType.NotFound", "hidden")));
        _moreInfo.Setup(m => m.ReadTaskTypeAsync(_org, root.Id, visit.Id, It.IsAny<Guid>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result.Failure<TaskTypeMoreInfoDto>(new Error("Workflow.TaskType.NotFound", "hidden")));
        var covering = Details(OrgScopeSet.FromRows([new OrgScopeRow(OrgLevels.Cbu, "R1", null)], Hierarchy));

        var all = (await covering.DetailsAsync(root.Id, _member, Operator, default)).Value.TaskTypes.Single();
        var selected = (await covering.TaskTypeAsync(root.Id, new(VisitId: visit.Id), _member, Operator, default)).Value.TaskType!;
        foreach (var type in new[] { all, selected })
        {
            type.MoreInfo.Should().BeNull("More Info the caller may not read is left out");
            type.Steps.SelectMany(x => x.Tasks).Select(t => t.Task.Id).Should().Equal([visible.Id], "an uncovered run's task is never materialized");
            type.Steps.Single().Tasks.Single().CanAct.Should().BeTrue();
        }
        (await covering.TaskTypeAsync(root.Id, new(WorkItemId: hidden.Id), _member, Operator, default)).Error.Should().Be(WorkflowActivityDetails.NotFound);

        var follower = new ActivityDetailAccess(MayAct: false, MayManage: false);
        var followed = (await covering.TaskTypeAsync(root.Id, new(VisitId: visit.Id), _member, follower, default)).Value;
        followed.Activity.Editable.Should().BeFalse();
        followed.TaskType!.Steps.Single().Tasks.Single().Should().Match<ActivityStepTaskDto>(t => !t.CanAct
            && t.DisabledReason!.Contains("cannot perform task actions"));
        (await covering.DetailsAsync(root.Id, Guid.NewGuid(), Operator, default)).Value.TaskTypes.Single().Steps.Single().Tasks.Single()
            .Should().Match<ActivityStepTaskDto>(t => !t.CanAct && t.DisabledReason == "Assigned to other roles or a group.");
    }

    [Fact]
    public async Task TheStandaloneRead_TakesOneSelectorAtMost_AndBothResolveTheSameVisit()
    {
        var s = await SeedReworkAsync();
        var details = Details();

        (await details.TaskTypeAsync(s.Root.Id, new(VisitId: s.Visit.Id, WorkItemId: s.Open.Id), _member, Operator, default)).Error
            .Should().Be(ActivityDetailErrors.SelectorConflict);
        (await details.TaskTypeAsync(Guid.NewGuid(), new(VisitId: Guid.NewGuid(), WorkItemId: Guid.NewGuid()), _member, Operator, default)).Error
            .Should().Be(ActivityDetailErrors.SelectorConflict, "rejected before any lookup, so it says nothing about the IDs");

        var current = (await details.TaskTypeAsync(s.Root.Id, ActivityTaskTypeSelector.Current, _member, Operator, default)).Value;
        current.CurrentState.Should().Be(ActivityCurrentStates.Multiple);
        current.TaskType.Should().BeNull("with several current visits none is picked");

        var byVisit = (await details.TaskTypeAsync(s.Root.Id, new(VisitId: s.Review.Id), _member, Operator, default)).Value;
        var byTask = (await details.TaskTypeAsync(s.Root.Id, new(WorkItemId: s.ReviewTask.Id), _member, Operator, default)).Value;
        byTask.TaskType.Should().BeEquivalentTo(byVisit.TaskType);
        byVisit.ActivitySteps.Should().BeEmpty("a selected visit carries no request-level steps");
        byVisit.CurrentTaskTypes.Select(v => v.ExecutionId).Should().Equal(s.Visit.Id, s.Review.Id);
    }

    [Fact]
    public async Task EveryFormBoundToAVisitedStep_Previews_InTheActivityAndStandaloneReads_WithoutInventedAnswersOrFill()
    {
        var root = Root();
        var earlier = Execution(root, "install", "Install meter", ActivityType.MainActivity, completedAfter: 10);
        var earlierChild = Child(root, earlier);
        var doneStep = Execution(earlierChild, "survey", "Survey", ActivityType.UserTask, startedAfter: 1, completedAfter: 5);
        var done = Task(earlierChild, doneStep, completed: true);
        var visit = Execution(root, "install", "Install meter", ActivityType.MainActivity, startedAfter: 20);
        var child = Child(root, visit);
        var step = Execution(child, "survey", "Survey", ActivityType.UserTask, startedAfter: 21);
        var open = Task(child, step);
        var other = Task(child, step);
        done.SetFormProgress(Progress("b", ("a", "DN15")));
        open.SetFormProgress(Progress("b", ("a", "DN20")));
        await _db.SaveChangesAsync();
        var forms = new Mock<IFormGateway>();
        forms.Setup(f => f.GetVersionSchemaAsync(_formA, 1, It.IsAny<CancellationToken>())).ReturnsAsync(SchemaA);
        forms.Setup(f => f.GetVersionSchemaAsync(_formB, 2, It.IsAny<CancellationToken>())).ReturnsAsync(SchemaB);
        forms.Setup(f => f.GetVersionSchemaAsync(_formC, 3, It.IsAny<CancellationToken>())).ReturnsAsync((string?)null);

        // One request per read, each with its own scope: the activity, the earlier visit alone and the open task's visit.
        var all = (await Details(assembler: Assembler(forms.Object)).DetailsAsync(root.Id, _member, Operator, default)).Value.TaskTypes;
        var history = (await Details(assembler: Assembler(forms.Object)).TaskTypeAsync(root.Id, new(VisitId: earlier.Id), _member, Operator, default))
            .Value.TaskType!;
        var follower = new ActivityDetailAccess(MayAct: false, MayManage: false);
        var followed = (await Details(assembler: Assembler(forms.Object)).TaskTypeAsync(root.Id, new(WorkItemId: open.Id), _member, follower, default))
            .Value.TaskType!;

        foreach (var task in new[] { all[0], history }.Select(t => t.Steps.Single().Tasks.Single()))
        {
            task.CanAct.Should().BeFalse("a completed task is history: never filled again");
            Previews(task.Task).Should().Equal(("a", _formA, 1, SchemaA), ("b", _formB, 2, SchemaB), ("c", _formC, 3, (string?)null));
            var submitted = task.Task.FormHistory.Should().ContainSingle().Subject;
            (submitted.StepId, submitted.SchemaJson, submitted.Answers["size"]!.ToString()).Should().Be(("a", SchemaA, "DN15"));
        }
        foreach (var (type, mayAct) in new[] { (all[1], true), (followed, false) })
        {
            var tasks = type.Steps.Single().Tasks;
            tasks.Select(t => t.Task.Id).Should().BeEquivalentTo([open.Id, other.Id]);
            tasks.Should().OnlyContain(t => t.CanAct == mayAct, "previews never change who may fill");
            var task = tasks.Single(t => t.Task.Id == open.Id).Task;
            Previews(task).Should().Equal(("a", _formA, 1, SchemaA), ("b", _formB, 2, SchemaB), ("c", _formC, 3, (string?)null));
            task.SelectedForm!.StepId.Should().Be("b");
            task.SelectedForm.SchemaJson.Should().Be(SchemaB);
            task.FormValues.Should().BeEmpty("the open form's answers are never invented from earlier visits");
            task.FormHistory!.Single().Answers["size"]!.ToString().Should().Be("DN20");
        }
        // Each version is read from the Form Engine once per request, however many tasks and visits reuse it.
        foreach (var (form, version) in new[] { (_formA, 1), (_formB, 2), (_formC, 3) })
            forms.Verify(f => f.GetVersionSchemaAsync(form, version, It.IsAny<CancellationToken>()), Times.Exactly(3));
        forms.Verify(f => f.GetVersionSchemaAsync(It.Is<Guid>(id => id != _formA && id != _formB && id != _formC), It.IsAny<int>(),
            It.IsAny<CancellationToken>()), Times.Never, "only versions bound to the visible tasks' nodes are looked up");
    }

    [Fact]
    public async Task OtherCallers_GetNoFormPreviewsAndNoExtraFormLookups_WhileOperationsReuseTheSchemasAlreadyRead()
    {
        var root = Root();
        var visit = Execution(root, "install", "Install meter", ActivityType.MainActivity, startedAfter: 20);
        var child = Child(root, visit);
        var open = Task(child, Execution(child, "survey", "Survey", ActivityType.UserTask, startedAfter: 21));
        open.SetFormProgress(Progress("b", ("a", "DN20")));
        await _db.SaveChangesAsync();
        var forms = new Mock<IFormGateway>();
        forms.Setup(f => f.GetVersionSchemaAsync(_formA, 1, It.IsAny<CancellationToken>())).ReturnsAsync(SchemaA);
        forms.Setup(f => f.GetVersionSchemaAsync(_formB, 2, It.IsAny<CancellationToken>())).ReturnsAsync(SchemaB);
        var assembler = Assembler(forms.Object);

        // The common read (management workspace, task commands and queries): active form and history only, as before.
        var common = await assembler.ToDtoAsync(open, true);
        common.FormPreviews.Should().BeNull();
        (common.SelectedForm!.SchemaJson, common.FormHistory!.Single().SchemaJson).Should().Be((SchemaB, SchemaA));
        forms.Verify(f => f.GetVersionSchemaAsync(_formC, 3, It.IsAny<CancellationToken>()), Times.Never, "no preview-only lookup");
        JsonSerializer.Serialize(common, new JsonSerializerOptions(JsonSerializerDefaults.Web)).Should().NotContain("formPreviews");

        // The Operations read: every bound step, the active and history schemas reused from this scope.
        Previews(await assembler.ToDtoAsync(open, true, includeFormPreviews: true))
            .Should().Equal(("a", _formA, 1, SchemaA), ("b", _formB, 2, SchemaB), ("c", _formC, 3, (string?)null));
        foreach (var (form, version) in new[] { (_formA, 1), (_formB, 2), (_formC, 3) })
            forms.Verify(f => f.GetVersionSchemaAsync(form, version, It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task CurrentTaskTypeEndpoint_WithoutSelector_KeepsCurrentTaskTypeKey_SelectorsReturnTaskType()
    {
        var header = new ActivityHeaderDto(Guid.NewGuid(), Guid.NewGuid(), "Install", null, "Running", null, null, "Normal", null, null, null, null, null,
            null, null, null, [], _now, null, null, false);
        var visit = new ActivityTaskTypeVisitDto(Guid.NewGuid(), null, "install", "Install meter", 1, "Active", null, null, _now, null, true);
        var detail = new ActivityTaskTypeDetailDto(visit, null, null, null, []);
        var map = new ActivityMapDto([], [], []);
        ActivityTaskTypeViewDto View(string state, ActivityTaskTypeDetailDto? type) => new(header, state, type is null ? [] : [visit], type, [], map);

        async Task<JsonElement> GetAsync(ActivityTaskTypeViewDto view, Guid? visitId = null, Guid? workItemId = null)
        {
            var reads = new Mock<IWorkflowActivityDetails>();
            reads.Setup(d => d.TaskTypeAsync(header.Id, It.IsAny<ActivityTaskTypeSelector>(), _member, It.IsAny<ActivityDetailAccess>(),
                It.IsAny<CancellationToken>())).ReturnsAsync(Result.Success(view));
            var authorization = new Mock<Microsoft.AspNetCore.Authorization.IAuthorizationService>();
            authorization.Setup(a => a.AuthorizeAsync(It.IsAny<System.Security.Claims.ClaimsPrincipal>(), It.IsAny<object?>(), It.IsAny<string>()))
                .ReturnsAsync(Microsoft.AspNetCore.Authorization.AuthorizationResult.Success());
            var actor = new Mock<IWorkflowActorContext>();
            actor.SetupGet(a => a.ActorId).Returns(_member);
            var services = new Mock<IServiceProvider>();
            services.Setup(s => s.GetService(typeof(ICurrentTenant))).Returns(new Tenant(_org));
            services.Setup(s => s.GetService(typeof(IWorkflowActorContext))).Returns(actor.Object);
            var controller = new global::Workflow.Api.Controllers.WorkflowActivityDetailsController(reads.Object, authorization.Object)
            {
                ControllerContext = new() { HttpContext = new Microsoft.AspNetCore.Http.DefaultHttpContext { RequestServices = services.Object } },
            };
            var body = ((Microsoft.AspNetCore.Mvc.OkObjectResult)await controller.TaskType(header.Id, visitId, workItemId, default)).Value;
            // The hosts' JSON settings: web defaults (camelCase) with enums as strings.
            var options = new JsonSerializerOptions(JsonSerializerDefaults.Web);
            options.Converters.Add(new System.Text.Json.Serialization.JsonStringEnumConverter());
            return JsonDocument.Parse(JsonSerializer.Serialize(body, body!.GetType(), options)).RootElement;
        }
        static string[] Keys(JsonElement json) => json.EnumerateObject().Select(p => p.Name).ToArray();

        foreach (var state in new[] { ActivityCurrentStates.None, ActivityCurrentStates.Multiple })
        {
            var none = await GetAsync(View(state, null));
            Keys(none).Should().Equal("activity", "currentState", "currentTaskType", "activitySteps");
            none.GetProperty("currentTaskType").ValueKind.Should().Be(JsonValueKind.Null);
            none.GetProperty("currentState").GetString().Should().Be(state);
        }
        var single = await GetAsync(View(ActivityCurrentStates.Single, detail));
        Keys(single).Should().Equal("activity", "currentState", "currentTaskType", "activitySteps");
        single.GetProperty("currentTaskType").GetProperty("visit").GetProperty("executionId").GetGuid().Should().Be(visit.ExecutionId);
        single.GetProperty("activity").GetProperty("id").GetGuid().Should().Be(header.Id);

        foreach (var selected in new[] { await GetAsync(View(ActivityCurrentStates.Single, detail), visitId: visit.ExecutionId),
                     await GetAsync(View(ActivityCurrentStates.Single, detail), workItemId: Guid.NewGuid()) })
        {
            Keys(selected).Should().Equal("activity", "currentState", "currentTaskTypes", "taskType", "activitySteps", "map");
            selected.GetProperty("taskType").GetProperty("visit").GetProperty("executionId").GetGuid().Should().Be(visit.ExecutionId);
        }
    }

    private const string SchemaA = """{"name_en":"Site survey","components":[{"key":"size"}]}""";
    private const string SchemaB = """{"name_en":"Meter check","components":[]}""";
    private readonly Guid _formA = Guid.NewGuid();
    private readonly Guid _formB = Guid.NewGuid();
    private readonly Guid _formC = Guid.NewGuid();

    private static IEnumerable<(string, Guid, int, string?)> Previews(WorkItemDto task) =>
        task.FormPreviews!.Select(p => (p.StepId, p.FormId, p.VersionNo, p.SchemaJson));

    private string Progress(string active, params (string StepId, string Size)[] submitted) => JsonSerializer.Serialize(new ActivityFormProgress
    {
        ActiveStepId = active,
        VisitId = Guid.NewGuid(),
        Visits = submitted.Select(v => new ActivityFormVisit
        {
            VisitId = Guid.NewGuid(),
            StepId = v.StepId,
            FormId = _formA,
            VersionNo = 1,
            SubmissionId = Guid.NewGuid(),
            SubmittedAt = _now,
            Answers = new() { ["size"] = v.Size },
        }).ToList(),
    });

    private WorkItemDtoAssembler Assembler(IFormGateway forms) => new(new WorkflowRequestRepository(_db), new WorkflowAssignmentGroupRepository(_db),
        new WorkflowInstanceRepository(_db), new ActivityInstanceRepository(_db), new WorkflowVersionRepository(_db), forms: forms);

    private WorkflowActivityDetails Details(OrgScopeSet? scope = null, IWorkItemDtoAssembler? assembler = null)
    {
        var scopes = new Mock<IOrgScopeProvider>();
        scopes.Setup(s => s.GetCurrentUserScopeAsync(It.IsAny<CancellationToken>())).ReturnsAsync(scope ?? OrgScopeSet.Unrestricted());
        var directory = new Mock<IOrgDirectory>();
        directory.Setup(d => d.GetUnitNamesAsync(It.IsAny<string>(), It.IsAny<IReadOnlyCollection<string>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Dictionary<string, OrgUnitName>());
        var groups = new Mock<IWorkflowGroupDirectory>();
        groups.Setup(g => g.IsMemberAsync(_org, _group, _member, It.IsAny<CancellationToken>())).ReturnsAsync(true);
        var stub = new Mock<IWorkItemDtoAssembler>();
        stub.Setup(a => a.ToDtoAsync(It.IsAny<WorkItem>(), true, true, It.IsAny<CancellationToken>()))
            .ReturnsAsync((WorkItem w, bool _, bool _, CancellationToken _) => new WorkItemDto(w.Id, w.WorkflowInstanceId, w.ActivityInstanceId,
                w.OrganizationId, w.AssignmentGroupId, null, w.ClaimedByUserId, w.ClaimedAt, w.CompletedByUserId, w.CompletedAt, w.DueAt,
                w.Status, w.ActionTaken, w.CommentText, w.CreatedAt, w.CreatedAt));
        assembler ??= stub.Object;
        var catalog = new Mock<IWorkflowTaskTypeCatalog>();
        catalog.Setup(c => c.DescribeAsync(It.IsAny<IReadOnlyCollection<Guid>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((IReadOnlyCollection<Guid> ids, CancellationToken _) => ids.Contains(_installType)
                ? [new WorkflowTaskTypeInfo(_installType, "INSTALL", "Install meter", "Install (ar)", "Fit the meter", null, true)] : []);
        return new WorkflowActivityDetails(_db, new Tenant(_org), scopes.Object, directory.Object, new WorkflowVersionRepository(_db),
            assembler, groups.Object, _moreInfo.Object, taskTypes: catalog.Object);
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
            ActivityDefinition.Create(childVersion.Id, "survey", ActivityType.UserTask, "Survey", _now, configurationJson: JsonSerializer.Serialize(
                new BusinessActivityConfiguration
                {
                    FormSteps = [new() { Id = "a", FormId = _formA, VersionNo = 1 }, new() { Id = "b", FormId = _formB, VersionNo = 2 },
                        new() { Id = "c", FormId = _formC, VersionNo = 3 }],
                }, IntegrationJson.Options)),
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
