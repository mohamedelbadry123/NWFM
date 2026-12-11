import { HttpErrorResponse } from '@angular/common/http';
import { Component, input, model, output, signal } from '@angular/core';
import { ComponentFixture, DeferBlockState, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Observable, of, throwError } from 'rxjs';
import { beforeEach, describe, expect, it } from 'vitest';
import { OperationsApiService } from '@ops/core/api/operations-api.service';
import type {
  ActivityCurrentTaskType,
  ActivityHeader,
  ActivityMap,
  ActivityOverview,
  ActivityStep,
  ActivityTaskTypeVisit,
  WorkItem,
} from '@ops/core/api/operations.models';
import { AuthStore } from '@ops/core/auth/auth.store';
import { LocaleService } from '@ops/core/i18n/locale.service';
import { ToastService } from '@ops/core/notifications/toast.service';
import { AssignTeamDialogComponent } from './assign-team-dialog.component';
import { CancelInstanceDialogComponent } from './cancel-instance-dialog.component';
import { EditInstanceDialogComponent } from './edit-instance-dialog.component';
import { InstanceDetailComponent, openStepTasks, workedSteps } from './instance-detail.component';
import { StepFormDialogComponent, type StepFormView } from './step-form-dialog.component';

const ROOT = 'root-1';

const HEADER: ActivityHeader = {
  id: ROOT,
  definitionId: 'def',
  workflowName: 'Leak repair',
  workflowNameAr: null,
  status: 'Running',
  businessStatus: { code: 'OPEN', nameEn: 'Open', nameAr: 'مفتوح' },
  reference: 'REF-7',
  priority: 'HIGH',
  departmentCode: null,
  departmentNameEn: null,
  departmentNameAr: null,
  dueAt: null,
  notes: null,
  latitude: null,
  longitude: null,
  address: null,
  location: [{ level: 'Cbu', code: 'R1', nameEn: 'North', nameAr: null }],
  startedAt: '2026-12-01T08:00:00Z',
  startedByName: 'Field Operator',
  completedAt: null,
  editable: true,
};

const MAP: ActivityMap = {
  currentNodeKeys: ['install'],
  nodes: [
    {
      nodeKey: 'start',
      activityType: 'Start',
      name: 'Start',
      x: 0,
      y: 0,
      state: 'Completed',
      future: null,
    },
    {
      nodeKey: 'install',
      activityType: 'MainActivity',
      name: 'Install meter',
      x: 200,
      y: 0,
      state: 'Active',
      future: null,
    },
    {
      nodeKey: 'close',
      activityType: 'MainActivity',
      name: 'Close',
      x: 500,
      y: 0,
      state: 'Pending',
      future: 'Possible',
    },
  ],
  edges: [
    {
      fromNodeKey: 'start',
      toNodeKey: 'install',
      isDefault: true,
      conditional: false,
      future: false,
    },
    {
      fromNodeKey: 'install',
      toNodeKey: 'close',
      isDefault: false,
      conditional: true,
      future: true,
    },
  ],
};

function visit(id: string, name: string, n: number, isCurrent: boolean): ActivityTaskTypeVisit {
  return {
    executionId: id,
    taskTypeId: 'type',
    nodeKey: name.toLowerCase(),
    name,
    visit: n,
    status: isCurrent ? 'Active' : 'Completed',
    phase: null,
    businessStatus: null,
    startedAt: '2026-12-01T09:00:00Z',
    endedAt: isCurrent ? null : '2026-12-01T10:00:00Z',
    isCurrent,
  };
}

function workItem(id: string, overrides: Partial<WorkItem> = {}): WorkItem {
  return {
    id,
    workflowInstanceId: 'child',
    activityInstanceId: 'step',
    assignmentGroupId: 'group',
    assignmentGroupName: 'Field crew',
    claimedByUserId: null,
    claimedAt: null,
    completedByUserId: null,
    completedAt: null,
    dueAt: null,
    status: 'Pending',
    actionTaken: null,
    commentText: null,
    createdAt: '2026-12-01T09:00:00Z',
    currentStepNameEn: null,
    currentStepNameAr: null,
    remainingSlaMinutes: null,
    availableOutcomes: [],
    formFields: null,
    formValues: null,
    instructionsEn: null,
    instructionsAr: null,
    selectedForm: { formId: 'form', versionNo: 2, schemaJson: null, visitId: 'v1', stepId: 's1' },
    formVisitId: null,
    ...overrides,
  };
}

function step(id: string, name: string, instanceId: string, items: WorkItem[]): ActivityStep {
  return {
    stepExecutionId: id,
    instanceId,
    executionName: 'Install child',
    nested: false,
    nodeKey: name.toLowerCase(),
    name,
    type: 'UserTask',
    status: 'Active',
    phase: null,
    businessStatus: null,
    startedAt: '2026-12-01T09:05:00Z',
    completedAt: null,
    dueAt: null,
    tasks: items.map((task) => ({
      task,
      canAct: true,
      disabledReason: null,
      completionBlocked: false,
      assignedTo: 'Field crew',
      assignedTeamId: null,
      assignedTeamName: null,
      claimedByName: null,
      completedByName: null,
    })),
  };
}

const SINGLE_OVERVIEW: ActivityOverview = {
  activity: HEADER,
  currentState: 'Single',
  taskTypes: [visit('v-1', 'Install', 1, false), visit('v-2', 'Install', 2, true)],
  map: MAP,
};

const SINGLE_CURRENT: ActivityCurrentTaskType = {
  activity: HEADER,
  currentState: 'Single',
  currentTaskType: {
    visit: visit('v-2', 'Install', 2, true),
    dueAt: null,
    moreInfo: {
      taskTypeId: 'type',
      taskTypeExecutionId: 'v-2',
      taskTypeName: 'Install',
      taskTypeNodeKey: 'install',
      state: 'Active',
      executionStatus: 'Active',
      startedAt: '2026-12-01T09:00:00Z',
      endedAt: null,
      sections: [
        {
          id: 's',
          titleEn: 'Site',
          titleAr: 'الموقع',
          fields: [
            { id: 'meter', labelEn: 'Meter', labelAr: 'العداد', state: 'Available', value: 'M-42' },
          ],
        },
      ],
    },
    steps: [step('step-1', 'Verify site', 'child', [workItem('task-1')])],
  },
  activitySteps: [],
};

class ApiStub {
  readonly calls: string[] = [];
  overview: Observable<ActivityOverview> = of(SINGLE_OVERVIEW);
  current: Observable<ActivityCurrentTaskType> = of(SINGLE_CURRENT);

  activityOverview(id: string): Observable<ActivityOverview> {
    this.calls.push('overview:' + id);
    return this.overview;
  }

  currentTaskType(id: string): Observable<ActivityCurrentTaskType> {
    this.calls.push('current:' + id);
    return this.current;
  }

  /** The work-item reads, answered per task (a queue per task, last answer repeats). */
  readonly taskForms = new Map<string, ActivityStep[]>();

  taskForm(workItemId: string): Observable<ActivityStep> {
    this.calls.push('task:' + workItemId);
    const answers = this.taskForms.get(workItemId) ?? [];
    const answer = answers.length > 1 ? answers.shift()! : answers[0];
    return answer ? of(answer) : throwError(() => new HttpErrorResponse({ status: 404 }));
  }
}

const PARALLEL_OVERVIEW: ActivityOverview = {
  ...SINGLE_OVERVIEW,
  currentState: 'Multiple',
  taskTypes: [visit('a', 'Install', 1, true), visit('b', 'Review', 1, true)],
  map: { ...MAP, currentNodeKeys: ['install', 'review'] },
};

const PARALLEL_CURRENT: ActivityCurrentTaskType = {
  activity: HEADER,
  currentState: 'Multiple',
  currentTaskType: null,
  activitySteps: [],
};

/** The Review Task Type's step, read by its task: another form than the Install step's. */
function reviewStep(visitId: string, canAct = true): ActivityStep {
  const s = step('review-step', 'Inspect', 'review-child', [
    workItem('task-r', {
      workflowInstanceId: 'review-child',
      selectedForm: {
        formId: 'review-form',
        versionNo: 5,
        schemaJson: null,
        visitId,
        stepId: 'r1',
      },
    }),
  ]);
  return {
    ...s,
    tasks: s.tasks.map((t) => ({
      ...t,
      canAct,
      disabledReason: canAct ? null : 'Held by another user.',
    })),
  };
}

@Component({ selector: 'ops-step-form-dialog', standalone: true, template: '' })
class StepFormDialogStub {
  readonly visible = model(false);
  readonly view = input<StepFormView | null>(null);
  readonly submitted = output<unknown>();
}

@Component({ selector: 'ops-edit-instance-dialog', standalone: true, template: '' })
class EditDialogStub {
  readonly visible = model(false);
  readonly instanceId = input<string | null>(null);
  readonly saved = output<void>();
}

@Component({ selector: 'ops-cancel-instance-dialog', standalone: true, template: '' })
class CancelDialogStub {
  readonly visible = model(false);
  readonly instanceId = input<string | null>(null);
  readonly reference = input<string | null>(null);
  readonly cancelled = output<void>();
}

@Component({ selector: 'ops-assign-team-dialog', standalone: true, template: '' })
class AssignDialogStub {
  readonly visible = model(false);
  readonly workItemId = input<string | null>(null);
  readonly stepName = input<string | null>(null);
  readonly assigned = output<unknown>();
}

describe('InstanceDetailComponent', () => {
  let api: ApiStub;

  beforeEach(async () => {
    api = new ApiStub();
    TestBed.configureTestingModule({
      imports: [InstanceDetailComponent],
      providers: [
        provideRouter([]),
        { provide: OperationsApiService, useValue: api },
        { provide: ToastService, useValue: { success: () => undefined, error: () => undefined } },
        { provide: AuthStore, useValue: { roles: () => [], hasPermission: () => true } },
        {
          provide: LocaleService,
          useValue: {
            locale: signal<'en' | 'ar'>('en'),
            isRtl: () => false,
            t: (en: string) => en,
            name: (en: string | null, ar: string | null) => en || ar || '—',
          },
        },
      ],
    });
    TestBed.overrideComponent(InstanceDetailComponent, {
      remove: {
        imports: [
          StepFormDialogComponent,
          EditInstanceDialogComponent,
          CancelInstanceDialogComponent,
          AssignTeamDialogComponent,
        ],
      },
      add: { imports: [StepFormDialogStub, EditDialogStub, CancelDialogStub, AssignDialogStub] },
    });
    await TestBed.compileComponents();
  });

  async function render(
    openForm: 'fill' | 'preview' | null = null,
    workItemId: string | null = null,
  ) {
    const fixture: ComponentFixture<InstanceDetailComponent> =
      TestBed.createComponent(InstanceDetailComponent);
    fixture.componentRef.setInput('instanceId', ROOT);
    fixture.componentRef.setInput('openForm', openForm);
    fixture.componentRef.setInput('workItemId', workItemId);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  const text = (el: HTMLElement, testId: string) =>
    el.querySelector(`[data-testid="${testId}"]`)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

  it('reads only the two activity endpoints, for the root request', async () => {
    await render();
    expect(api.calls.sort()).toEqual(['current:' + ROOT, 'overview:' + ROOT]);
  });

  it('shows one current task type with its steps, forms and More Info, and every visit', async () => {
    const { fixture, el } = await render();
    const [map] = await fixture.getDeferBlocks();
    await map!.render(DeferBlockState.Complete);
    expect(text(el, 'map-current')).toBe('Install meter');
    expect(el.querySelector('[data-node="close"] rect')!.getAttribute('class')).toContain(
      'live-node--possible',
    );

    expect(text(el, 'current-task-type-name')).toBe('Install · visit 2');
    expect(text(el, 'more-info')).toContain('M-42');
    const visits = el.querySelectorAll('[data-testid="visited-task-types"] article');
    expect(visits.length).toBe(2);
    expect(visits[0]!.textContent).toContain('Install');
    expect(visits[1]!.classList.contains('ops-current')).toBe(true);
    const task = el.querySelector('[data-task="task-1"]')!;
    expect(task.textContent).toContain('Verify site');
    expect(task.textContent).toContain('Fill form');
    expect(task.textContent).toContain('Field crew');
    expect(el.querySelector('[data-testid="current-multiple"]')).toBeNull();
  });

  it('with parallel task types names them all and shows no task type panel or steps', async () => {
    api.overview = of({
      ...SINGLE_OVERVIEW,
      currentState: 'Multiple',
      taskTypes: [visit('a', 'Install', 1, true), visit('b', 'Review', 1, true)],
      map: { ...MAP, currentNodeKeys: ['install', 'review'] },
    });
    api.current = of({
      activity: HEADER,
      currentState: 'Multiple',
      currentTaskType: null,
      activitySteps: [],
    });

    const { el } = await render();

    expect(text(el, 'current-multiple')).toContain('Install, Review');
    expect(text(el, 'current-task-types')).toBe('Install, Review');
    expect(el.querySelector('[data-testid="current-task-type-name"]')).toBeNull();
    expect(el.querySelector('[data-testid="open-tasks"]')).toBeNull();
    expect(el.querySelectorAll('[data-testid="visited-task-types"] .ops-current').length).toBe(2);
  });

  it('with no current task type says so and still offers the request’s own open steps', async () => {
    api.overview = of({ ...SINGLE_OVERVIEW, currentState: 'None', taskTypes: [] });
    api.current = of({
      activity: HEADER,
      currentState: 'None',
      currentTaskType: null,
      activitySteps: [
        step('root-step', 'Approve', ROOT, [workItem('root-task', { selectedForm: null })]),
      ],
    });

    const { el } = await render();

    expect(el.querySelector('[data-testid="current-none"]')).not.toBeNull();
    const task = el.querySelector('[data-task="root-task"]')!;
    expect(task.textContent).toContain('Approve');
    expect(task.textContent).toContain('Request step');
  });

  it('opens the current step’s form when the grid asked for it', async () => {
    const { fixture } = await render('fill');
    const dialog = fixture.debugElement.query(
      (d) => d.componentInstance instanceof StepFormDialogStub,
    ).componentInstance as StepFormDialogStub;
    expect(dialog.visible()).toBe(true);
    expect(dialog.view()).toEqual(
      expect.objectContaining({
        mode: 'fill',
        workItemId: 'task-1',
        stepName: 'Verify site',
        visitId: 'v1',
      }),
    );
  });

  function formDialog(fixture: ComponentFixture<InstanceDetailComponent>): StepFormDialogStub {
    return fixture.debugElement.query((d) => d.componentInstance instanceof StepFormDialogStub)
      .componentInstance as StepFormDialogStub;
  }

  describe('the grid row’s task wins', () => {
    const twoForms: ActivityCurrentTaskType = {
      ...SINGLE_CURRENT,
      currentTaskType: {
        ...SINGLE_CURRENT.currentTaskType!,
        steps: [
          step('step-1', 'Verify site', 'child', [workItem('task-1')]),
          step('step-2', 'Photograph meter', 'child', [
            workItem('task-2', {
              selectedForm: {
                formId: 'photo-form',
                versionNo: 3,
                schemaJson: null,
                visitId: 'p1',
                stepId: 's2',
              },
            }),
          ]),
        ],
      },
    };

    it('fills the clicked task’s form, not the first actionable one', async () => {
      api.current = of(twoForms);

      const { fixture } = await render('fill', 'task-2');

      expect(formDialog(fixture).visible()).toBe(true);
      expect(formDialog(fixture).view()).toEqual(
        expect.objectContaining({
          mode: 'fill',
          workItemId: 'task-2',
          formId: 'photo-form',
          visitId: 'p1',
        }),
      );
      expect(api.calls.sort()).toEqual(['current:' + ROOT, 'overview:' + ROOT]);
    });

    it('previews the clicked task’s form even when another task can be filled', async () => {
      api.current = of(twoForms);

      const { fixture } = await render('preview', 'task-2');

      expect(formDialog(fixture).view()).toEqual(
        expect.objectContaining({ mode: 'preview', workItemId: 'task-2', formId: 'photo-form' }),
      );
    });

    it('with parallel task types reads the clicked task by its own ID and fills its form', async () => {
      api.overview = of(PARALLEL_OVERVIEW);
      api.current = of(PARALLEL_CURRENT);
      api.taskForms.set('task-r', [reviewStep('r-v1')]);

      const { fixture, el } = await render('fill', 'task-r');

      expect(formDialog(fixture).view()).toEqual(
        expect.objectContaining({
          mode: 'fill',
          workItemId: 'task-r',
          stepName: 'Inspect',
          formId: 'review-form',
          versionNo: 5,
          visitId: 'r-v1',
          contextId: 'task-r:r-v1',
        }),
      );
      // Both activity reads stay on the root; the task read fills no Task Type panel.
      expect(api.calls.filter((c) => !c.startsWith('task:')).sort()).toEqual([
        'current:' + ROOT,
        'overview:' + ROOT,
      ]);
      expect(api.calls).toContain('task:task-r');
      expect(el.querySelector('[data-testid="current-task-type-name"]')).toBeNull();
      expect(el.querySelector('[data-testid="open-tasks"]')).toBeNull();
    });

    it('with parallel task types previews the clicked task', async () => {
      api.overview = of(PARALLEL_OVERVIEW);
      api.current = of(PARALLEL_CURRENT);
      api.taskForms.set('task-r', [reviewStep('r-v1')]);

      const { fixture } = await render('preview', 'task-r');

      expect(formDialog(fixture).view()).toEqual(
        expect.objectContaining({
          mode: 'preview',
          workItemId: 'task-r',
          formId: 'review-form',
          mapping: null,
        }),
      );
    });

    it('keeps permissions: a clicked task the caller may not act on only previews', async () => {
      api.overview = of(PARALLEL_OVERVIEW);
      api.current = of(PARALLEL_CURRENT);
      api.taskForms.set('task-r', [reviewStep('r-v1', false)]);

      const { fixture } = await render('fill', 'task-r');

      expect(formDialog(fixture).view()).toEqual(
        expect.objectContaining({ mode: 'preview', workItemId: 'task-r', outcome: null }),
      );
    });

    it('after a submit, reopens the same task’s next form across parallel task types', async () => {
      api.overview = of(PARALLEL_OVERVIEW);
      api.current = of(PARALLEL_CURRENT);
      api.taskForms.set('task-r', [reviewStep('r-v1'), reviewStep('r-v2')]);
      const { fixture } = await render('fill', 'task-r');
      const dialog = formDialog(fixture);
      api.calls.length = 0;

      dialog.submitted.emit({ workItemId: 'task-r', visitId: 'r-v1' });
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();

      expect(api.calls.sort()).toEqual(['current:' + ROOT, 'overview:' + ROOT, 'task:task-r']);
      expect(dialog.visible()).toBe(true);
      expect(dialog.view()).toEqual(
        expect.objectContaining({ mode: 'fill', workItemId: 'task-r', visitId: 'r-v2' }),
      );
    });
  });

  it('shows the server’s message for a missing or out-of-coverage request', async () => {
    const notFound = throwError(
      () =>
        new HttpErrorResponse({
          status: 404,
          error: { code: 'Workflow.Activity.NotFound', message: 'Instance not found.' },
        }),
    );
    api.overview = notFound;
    api.current = notFound;

    const { el } = await render();

    expect(el.textContent).toContain('Instance not found.');
    expect(el.textContent).toContain('Try again');
  });
});

describe('workedSteps', () => {
  it('takes the current task type’s steps and the request’s own, and only open tasks wait on a person', () => {
    const done = workItem('done', { status: 'Completed' });
    const typeStep = step('s1', 'Verify', 'child', [workItem('open'), done]);
    const rootStep = step('s2', 'Approve', ROOT, [workItem('root')]);
    const steps = workedSteps({
      activity: HEADER,
      currentState: 'Single',
      currentTaskType: { ...SINGLE_CURRENT.currentTaskType!, steps: [typeStep] },
      activitySteps: [rootStep],
    });

    expect(steps.map((s) => s.stepExecutionId)).toEqual(['s1', 's2']);
    expect(openStepTasks(steps).map((o) => o.item.task.id)).toEqual(['open', 'root']);
    expect(workedSteps(null)).toEqual([]);
  });
});
