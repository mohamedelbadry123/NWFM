import { seedTestStatuses } from '@ops/core/api/status-catalog.testing';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, input, model, output, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Observable, Subject, of, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OperationsApiService } from '@ops/core/api/operations-api.service';
import type {
  ActivityDetails,
  ActivityHeader,
  ActivityMap,
  ActivityStep,
  ActivityTaskTypeDetail,
  ActivityTaskTypeSelector,
  ActivityTaskTypeView,
  ActivityTaskTypeVisit,
  WorkItem,
} from '@ops/core/api/operations.models';
import { AuthStore } from '@ops/core/auth/auth.store';
import { LocaleService } from '@ops/core/i18n/locale.service';
import { ToastService } from '@ops/core/notifications/toast.service';
import { AssignTeamDialogComponent } from './assign-team-dialog.component';
import { CancelInstanceDialogComponent } from './cancel-instance-dialog.component';
import { EditInstanceDialogComponent } from './edit-instance-dialog.component';
import {
  InstanceDetailComponent,
  childSteps,
  loadedSteps,
  openStepTasks,
  pendingForms,
  topSteps,
} from './instance-detail.component';
import { DynamicFormRendererComponent } from '@nwfm/shared/components/dynamic-form/dynamic-form-renderer.component';
import { StepFormDialogComponent, type StepFormView } from './step-form-dialog.component';

const ROOT = 'root-1';

const HEADER: ActivityHeader = {
  id: ROOT,
  definitionId: 'def',
  workflowName: 'Meter installation',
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

/** Survey done, Installation current. */
const MAP: ActivityMap = {
  currentNodeKeys: ['installation'],
  nodes: [
    {
      nodeKey: 'survey',
      activityType: 'MainActivity',
      name: 'Survey',
      x: 0,
      y: 0,
      state: 'Completed',
      future: null,
    },
    {
      nodeKey: 'installation',
      activityType: 'MainActivity',
      name: 'Installation',
      x: 300,
      y: 0,
      state: 'Active',
      future: null,
    },
  ],
  edges: [
    {
      fromNodeKey: 'survey',
      toNodeKey: 'installation',
      isDefault: true,
      conditional: false,
      future: false,
    },
  ],
};

function visit(id: string, name: string, n: number, isCurrent: boolean): ActivityTaskTypeVisit {
  return {
    executionId: id,
    taskTypeId: 'type-' + name.toLowerCase(),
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
    assignedToName: 'Field crew',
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

function step(
  id: string,
  name: string,
  instanceId: string,
  items: WorkItem[],
  extra: Partial<ActivityStep> & { canAct?: boolean } = {},
): ActivityStep {
  const { canAct = true, ...rest } = extra;
  return {
    stepExecutionId: id,
    instanceId,
    executionName: 'Child workflow',
    nested: false,
    nodeKey: name.toLowerCase(),
    name,
    type: 'UserTask',
    status: items.some((i) => i.status === 'Pending' || i.status === 'Claimed')
      ? 'Active'
      : 'Completed',
    phase: null,
    businessStatus: null,
    startedAt: '2026-12-01T09:05:00Z',
    completedAt: null,
    dueAt: null,
    parentStepExecutionId: null,
    depth: 0,
    tasks: items.map((task) => ({
      task,
      canAct: canAct && (task.status === 'Pending' || task.status === 'Claimed'),
      disabledReason: canAct ? null : 'Assigned to other roles or a group.',
      completionBlocked: false,
      assignedTo: 'Field crew',
      assignedTeamId: null,
      assignedTeamName: null,
      claimedByName: null,
      completedByName: task.status === 'Completed' ? 'Surveyor' : null,
    })),
    ...rest,
  };
}

/** The completed Survey: one step whose form was submitted with its answers. */
const SURVEY_TASK = workItem('survey-task', {
  workflowInstanceId: 'survey-child',
  status: 'Completed',
  completedAt: '2026-12-01T09:50:00Z',
  actionTaken: 'SUBMIT',
  selectedForm: {
    formId: 'survey-form',
    versionNo: 1,
    schemaJson: null,
    visitId: 'sv1',
    stepId: 'q1',
  },
  formSteps: [{ id: 'q1', formId: 'survey-form', versionNo: 1, name: 'Site survey' }],
  formHistory: [
    {
      visitId: 'sv1',
      stepId: 'q1',
      formId: 'survey-form',
      versionNo: 1,
      submissionId: 'sub-1',
      submittedAt: '2026-12-01T09:45:00Z',
      ruleId: null,
      destination: null,
      answers: { meter: 'M-42' },
      schemaJson: null,
    },
  ],
});

function survey(): ActivityTaskTypeDetail {
  return {
    visit: visit('survey-exec', 'Survey', 1, false),
    taskType: {
      id: 'type-survey',
      code: 'SURVEY',
      nameEn: 'Site survey',
      nameAr: 'مسح الموقع',
      descriptionEn: 'Check the site before installing.',
      descriptionAr: null,
      isActive: true,
    },
    dueAt: null,
    moreInfo: null,
    steps: [step('survey-step', 'Survey site', 'survey-child', [SURVEY_TASK])],
  };
}

/** The current Installation: an unfilled two-form step, and an inspection run called by it. */
function installation(canAct = true, visitId = 'iv1'): ActivityTaskTypeDetail {
  return {
    visit: visit('install-exec', 'Installation', 1, true),
    taskType: null,
    dueAt: null,
    moreInfo: null,
    steps: [
      step(
        'install-step',
        'Install meter',
        'install-child',
        [
          workItem('install-task', {
            workflowInstanceId: 'install-child',
            selectedForm: {
              formId: 'install-form',
              versionNo: 2,
              schemaJson: null,
              visitId,
              stepId: 'f1',
            },
            formSteps: [
              { id: 'f1', formId: 'install-form', versionNo: 2, name: 'Fitting' },
              { id: 'f2', formId: 'photo-form', versionNo: 1, name: 'Photos' },
            ],
          }),
        ],
        { canAct },
      ),
      step('call-step', 'Inspection', 'install-child', [], {
        type: 'CallActivity',
        status: 'Active',
      }),
      step(
        'nested-step',
        'Inspect seal',
        'inspection-run',
        [workItem('nested-task', { workflowInstanceId: 'inspection-run', selectedForm: null })],
        {
          nested: true,
          executionName: 'Inspection workflow',
          parentStepExecutionId: 'call-step',
          depth: 1,
        },
      ),
    ],
  };
}

function details(types: ActivityTaskTypeDetail[] = [survey(), installation()]): ActivityDetails {
  return {
    activity: HEADER,
    currentState: types.filter((t) => t.visit.isCurrent).length > 1 ? 'Multiple' : 'Single',
    taskTypes: types,
    activitySteps: [],
    map: MAP,
  };
}

function viewOf(type: ActivityTaskTypeDetail): ActivityTaskTypeView {
  return {
    activity: HEADER,
    currentState: 'Single',
    currentTaskTypes: [visit('install-exec', 'Installation', 1, true)],
    taskType: type,
    activitySteps: [],
    map: MAP,
  };
}

const SCHEMA_FIT = '{"name_en":"Fitting form","components":[]}';
const SCHEMA_PHOTOS = '{"name_en":"Photo form","components":[]}';
const SCHEMA_SIGN = '{"name_en":"Sign-off form","components":[]}';

/** The visit with its first task changed: e.g. the server's blank previews, or values it already holds. */
function withFirstTask(
  type: ActivityTaskTypeDetail,
  overrides: Partial<WorkItem>,
): ActivityTaskTypeDetail {
  const [first, ...rest] = type.steps;
  const tasks = first!.tasks.map((t, i) => (i ? t : { ...t, task: { ...t.task, ...overrides } }));
  return { ...type, steps: [{ ...first!, tasks }, ...rest] };
}

/** Installation whose second form (Photos) has not been reached; its preview schema as the server sent it. */
function installationWithPreviews(photos: string | null, canAct = true): ActivityTaskTypeDetail {
  return withFirstTask(installation(canAct), {
    formValues: { fitted: true },
    formPreviews: [
      { stepId: 'f1', formId: 'install-form', versionNo: 2, schemaJson: SCHEMA_FIT },
      { stepId: 'f2', formId: 'photo-form', versionNo: 1, schemaJson: photos },
    ],
  });
}

/** Survey completed with its first form only: the second (Sign-off) was never reached. */
function surveyWithUnreachedForm(): ActivityTaskTypeDetail {
  return withFirstTask(survey(), {
    formSteps: [
      { id: 'q1', formId: 'survey-form', versionNo: 1, name: 'Site survey' },
      { id: 'q2', formId: 'sign-form', versionNo: 3, name: 'Sign-off' },
    ],
    formPreviews: [
      { stepId: 'q1', formId: 'survey-form', versionNo: 1, schemaJson: null },
      { stepId: 'q2', formId: 'sign-form', versionNo: 3, schemaJson: SCHEMA_SIGN },
    ],
  });
}

/** Answers per call key; a queue repeats its last answer. */
class ApiStub {
  readonly calls: string[] = [];
  readonly answers = new Map<string, Observable<unknown>[]>();

  answer(key: string, ...values: Observable<unknown>[]): void {
    this.answers.set(key, values);
  }

  private reply<T>(key: string, fallback?: () => Observable<T>): Observable<T> {
    this.calls.push(key);
    const queue = this.answers.get(key);
    if (queue?.length) return (queue.length > 1 ? queue.shift()! : queue[0]!) as Observable<T>;
    return fallback ? fallback() : throwError(() => new HttpErrorResponse({ status: 404 }));
  }

  activityDetails(id: string): Observable<ActivityDetails> {
    return this.reply('details:' + id, () => of(details()));
  }

  taskTypeView(id: string, selector: ActivityTaskTypeSelector): Observable<ActivityTaskTypeView> {
    if ('workItemId' in selector) return this.reply(`workItem:${id}:${selector.workItemId}`);
    return this.reply(`visit:${id}:${selector.visitId}`, () =>
      of(viewOf(selector.visitId === 'survey-exec' ? survey() : installation())),
    );
  }

  taskForm(workItemId: string): Observable<ActivityStep> {
    return this.reply('task:' + workItemId);
  }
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

@Component({
  selector: 'app-dynamic-form-renderer',
  standalone: true,
  template: '<span data-testid="renderer-stub"></span>',
})
class RendererStub {
  readonly definition = input<Record<string, unknown> | null>(null);
  readonly answers = input<Record<string, unknown> | null>(null);
  readonly readOnly = input(false);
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
        {
          provide: ToastService,
          useValue: { success: () => undefined, error: () => undefined },
        },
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
          DynamicFormRendererComponent,
        ],
      },
      add: {
        imports: [
          StepFormDialogStub,
          EditDialogStub,
          CancelDialogStub,
          AssignDialogStub,
          RendererStub,
        ],
      },
    });
    await TestBed.compileComponents();
  });

  afterEach(() => {
    document.body.querySelectorAll('.p-dialog-mask, .p-dialog').forEach((n) => n.remove());
  });

  async function render(
    inputs: {
      openForm?: 'fill' | 'preview' | null;
      workItemId?: string | null;
      taskTypeExecutionId?: string | null;
      taskTypeOfWorkItem?: boolean;
    } = {},
  ) {
    const fixture: ComponentFixture<InstanceDetailComponent> =
      TestBed.createComponent(InstanceDetailComponent);
    fixture.componentRef.setInput('instanceId', ROOT);
    fixture.componentRef.setInput('openForm', inputs.openForm ?? null);
    fixture.componentRef.setInput('workItemId', inputs.workItemId ?? null);
    fixture.componentRef.setInput('taskTypeExecutionId', inputs.taskTypeExecutionId ?? null);
    fixture.componentRef.setInput('taskTypeOfWorkItem', inputs.taskTypeOfWorkItem ?? false);
    await settle(fixture);
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  async function settle(fixture: ComponentFixture<InstanceDetailComponent>) {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function click(
    fixture: ComponentFixture<InstanceDetailComponent>,
    scope: Element,
    testId: string,
  ) {
    const host = scope.querySelector(`[data-testid="${testId}"]`);
    expect(host, testId).not.toBeNull();
    (host!.querySelector('button') ?? (host as HTMLElement)).click();
    await settle(fixture);
  }

  const visitEl = (el: HTMLElement, id: string) => el.querySelector(`[data-visit="${id}"]`)!;
  const text = (scope: Element, testId: string) =>
    scope.querySelector(`[data-testid="${testId}"]`)?.textContent?.replace(/\s+/g, ' ').trim() ??
    '';

  function formDialog(fixture: ComponentFixture<InstanceDetailComponent>): StepFormDialogStub {
    return fixture.debugElement.query((d) => d.componentInstance instanceof StepFormDialogStub)
      .componentInstance as StepFormDialogStub;
  }

  describe('the activity', () => {
    it('reads every visit once; Survey expands to its saved answers and previews them', async () => {
      const { fixture, el } = await render();

      expect(api.calls).toEqual(['details:' + ROOT]);
      const surveyEl = visitEl(el, 'survey-exec');
      const installEl = visitEl(el, 'install-exec');
      expect(surveyEl.querySelector('[data-testid="visit-body"]')).toBeNull();
      expect(surveyEl.querySelector('[data-testid="visit-current"]')).toBeNull();
      expect(installEl.querySelector('[data-testid="visit-current"]')).not.toBeNull();
      expect(text(el, 'current-task-types')).toBe('Installation');

      await click(fixture, surveyEl, 'toggle-visit');

      expect(text(surveyEl, 'visit-info')).toContain('Site survey');
      expect(text(surveyEl, 'visit-info')).toContain('SURVEY');
      const submitted = surveyEl.querySelector('[data-testid="form-submitted"]')!;
      expect(submitted.textContent).toContain('M-42');
      expect(surveyEl.querySelector('[data-testid="form-unsubmitted"]')).toBeNull();
      expect(surveyEl.querySelector('[data-testid="fill-form"]')).toBeNull();

      await click(fixture, surveyEl, 'preview-submitted');

      expect(formDialog(fixture).view()).toEqual(
        expect.objectContaining({
          mode: 'preview',
          workItemId: 'survey-task',
          formId: 'survey-form',
          versionNo: 1,
          contextId: 'survey-task:sv1',
          answers: { meter: 'M-42' },
        }),
      );
      expect(api.calls).toEqual(['details:' + ROOT]);
    });

    it('shows Installation’s unsubmitted forms and lets an eligible user fill its step', async () => {
      const { fixture, el } = await render();
      const installEl = visitEl(el, 'install-exec');

      const pending = installEl.querySelectorAll('[data-testid="form-unsubmitted"]');
      expect([...pending].map((p) => p.getAttribute('data-active'))).toEqual(['true', 'false']);
      expect(pending[1]!.textContent).toContain('Photos');
      expect(installEl.querySelector('[data-testid="form-submitted"]')).toBeNull();

      await click(fixture, installEl.querySelector('[data-task="install-task"]')!, 'fill-form');

      expect(formDialog(fixture).visible()).toBe(true);
      expect(formDialog(fixture).view()).toEqual(
        expect.objectContaining({
          mode: 'fill',
          workItemId: 'install-task',
          formId: 'install-form',
          versionNo: 2,
          visitId: 'iv1',
          contextId: 'install-task:iv1',
        }),
      );
    });

    it('previews a form not reached yet blank and read-only, never with the task’s answers', async () => {
      api.answer(
        'details:' + ROOT,
        of(details([survey(), installationWithPreviews(SCHEMA_PHOTOS)])),
      );
      const { fixture, el } = await render();
      const pending = visitEl(el, 'install-exec').querySelectorAll(
        '[data-testid="form-unsubmitted"]',
      );

      expect(pending[0]!.querySelector('[data-testid="preview-unsubmitted"]')).toBeNull();
      expect(pending[1]!.textContent).toContain('Photo form');
      expect(pending[1]!.querySelector('[data-testid="fill-form"]')).toBeNull();
      await click(fixture, pending[1]!, 'preview-unsubmitted');

      expect(formDialog(fixture).view()).toEqual(
        expect.objectContaining({
          mode: 'preview',
          workItemId: 'install-task',
          formId: 'photo-form',
          versionNo: 1,
          schemaJson: SCHEMA_PHOTOS,
          answers: null,
          mapping: null,
          outcome: null,
        }),
      );
      expect(api.calls).toEqual(['details:' + ROOT]);
    });

    it('says a form’s preview is unavailable when its version could not be read', async () => {
      api.answer('details:' + ROOT, of(details([survey(), installationWithPreviews(null)])));
      const { el } = await render();
      const photos = visitEl(el, 'install-exec').querySelectorAll(
        '[data-testid="form-unsubmitted"]',
      )[1]!;

      expect(photos.querySelector('[data-testid="preview-unsubmitted"]')).toBeNull();
      expect(text(photos, 'preview-unavailable')).toBe('Preview unavailable');
      expect(photos.textContent).toContain('Photos');
    });

    it('offers no fill to a user who may not act, and says why', async () => {
      api.answer('details:' + ROOT, of(details([survey(), installation(false)])));
      const { el } = await render();
      const task = visitEl(el, 'install-exec').querySelector('[data-task="install-task"]')!;

      expect(task.querySelector('[data-testid="fill-form"]')).toBeNull();
      expect(task.textContent).toContain('Assigned to other roles or a group.');
      expect(task.textContent).toContain('Preview form');
    });

    it('nests a called run’s steps under the call step that started it', async () => {
      const { el } = await render();
      const call = visitEl(el, 'install-exec').querySelector('[data-step="call-step"]')!;

      expect(
        call.querySelector('[data-testid="nested-steps"] [data-step="nested-step"]'),
      ).not.toBeNull();
      expect(text(call, 'nested-steps')).toContain('Inspection workflow');
    });

    it('names repeated visits and never marks an earlier one current', async () => {
      const first = { ...installation(), visit: visit('install-1', 'Installation', 1, false) };
      const second = { ...installation(), visit: visit('install-2', 'Installation', 2, true) };
      api.answer('details:' + ROOT, of(details([first, second])));

      const { el } = await render();

      expect(text(visitEl(el, 'install-1'), 'visit-name')).toBe('Installation');
      expect(text(visitEl(el, 'install-2'), 'visit-name')).toBe('Installation · visit 2');
      expect(visitEl(el, 'install-1').querySelector('[data-testid="visit-current"]')).toBeNull();
      expect(text(el, 'current-task-types')).toBe('Installation · visit 2');
    });

    it('with parallel visits fills the grid row’s own task, from what is already loaded', async () => {
      const review: ActivityTaskTypeDetail = {
        visit: visit('review-exec', 'Review', 1, true),
        taskType: null,
        dueAt: null,
        moreInfo: null,
        steps: [
          step('review-step', 'Review install', 'review-child', [
            workItem('review-task', {
              selectedForm: {
                formId: 'review-form',
                versionNo: 5,
                schemaJson: null,
                visitId: 'rv1',
                stepId: null,
              },
            }),
          ]),
        ],
      };
      api.answer('details:' + ROOT, of(details([survey(), installation(), review])));

      const { fixture, el } = await render({ openForm: 'fill', workItemId: 'review-task' });

      expect(formDialog(fixture).view()).toEqual(
        expect.objectContaining({
          mode: 'fill',
          workItemId: 'review-task',
          formId: 'review-form',
          visitId: 'rv1',
        }),
      );
      expect(api.calls).toEqual(['details:' + ROOT]);
      expect(visitEl(el, 'review-exec').querySelector('[data-testid="visit-body"]')).not.toBeNull();
      expect(
        visitEl(el, 'install-exec').querySelector('[data-testid="visit-body"]'),
      ).not.toBeNull();
    });

    it('shows the server’s message for a missing or out-of-coverage request', async () => {
      api.answer(
        'details:' + ROOT,
        throwError(
          () =>
            new HttpErrorResponse({
              status: 404,
              error: { code: 'Workflow.Activity.NotFound', message: 'Instance not found.' },
            }),
        ),
      );

      const { el } = await render();

      expect(el.textContent).toContain('Instance not found.');
      expect(el.textContent).toContain('Try again');
    });
  });

  describe('one task type visit', () => {
    it('opens Survey alone from its panel; the workflow shows Survey selected and Installation current', async () => {
      const { fixture, el } = await render();

      await click(fixture, visitEl(el, 'survey-exec'), 'open-visit');

      expect(api.calls).toEqual(['details:' + ROOT, `visit:${ROOT}:survey-exec`]);
      expect(el.querySelector('[data-testid="visited-task-types"]')).toBeNull();
      const selected = el.querySelector('[data-testid="selected-task-type"]')!;
      expect(selected.querySelectorAll('[data-visit]').length).toBe(1);
      expect(selected.querySelector('[data-testid="form-submitted"]')!.textContent).toContain(
        'M-42',
      );
      expect(selected.querySelector('[data-task="install-task"]')).toBeNull();
      expect(text(el, 'selected-visit-state')).toBe('Completed');
      expect(text(el, 'standalone-current')).toBe('Installation');

      await click(fixture, el, 'open-workflow');

      const map = document.body.querySelector('[data-testid="activity-map"]')!;
      expect(map).not.toBeNull();
      expect(text(map, 'map-current')).toBe('Installation');
      expect(text(map, 'map-selected')).toContain('Survey');
      expect(text(map, 'map-selected-state')).toBe('Completed');
      expect(map.querySelector('[data-node="survey"] rect')!.getAttribute('class')).toContain(
        'live-node--selected',
      );
    });

    it('renders a visit in the same shape as inside the activity', async () => {
      const { el: activity, fixture } = await render();
      await click(fixture, visitEl(activity, 'survey-exec'), 'toggle-visit');
      // Text and structure (PrimeNG generates its own element IDs per instance).
      const shape = (body: Element) => ({
        text: body.textContent!.replace(/\s+/g, ' ').trim(),
        parts: [...body.querySelectorAll('[data-testid],[data-step],[data-task]')].map(
          (n) =>
            n.getAttribute('data-testid') ??
            n.getAttribute('data-step') ??
            n.getAttribute('data-task'),
        ),
      });
      const inside = shape(
        visitEl(activity, 'survey-exec').querySelector('[data-testid="visit-body"]')!,
      );

      const { el } = await render({ taskTypeExecutionId: 'survey-exec' });

      expect(
        shape(visitEl(el, 'survey-exec').querySelector('[data-testid="visit-body"]')!),
      ).toEqual(inside);
      expect(inside.parts).toContain('form-submitted');
    });

    it('goes back to the whole request with that visit expanded', async () => {
      const { fixture, el } = await render({ taskTypeExecutionId: 'survey-exec' });
      expect(api.calls).toEqual([`visit:${ROOT}:survey-exec`]);

      await click(fixture, el, 'show-activity');

      expect(api.calls).toEqual([`visit:${ROOT}:survey-exec`, 'details:' + ROOT]);
      expect(visitEl(el, 'survey-exec').querySelector('[data-testid="visit-body"]')).not.toBeNull();
      expect(
        visitEl(el, 'install-exec').querySelector('[data-testid="visit-body"]'),
      ).not.toBeNull();
    });

    it('opens a grid row’s task as its own visit, fills exactly it and follows its next form', async () => {
      api.answer(`workItem:${ROOT}:install-task`, of(viewOf(installation())));
      api.answer(`visit:${ROOT}:install-exec`, of(viewOf(installation(true, 'iv2'))));

      const { fixture } = await render({
        openForm: 'fill',
        workItemId: 'install-task',
        taskTypeOfWorkItem: true,
      });

      expect(api.calls).toEqual([`workItem:${ROOT}:install-task`]);
      const dialog = formDialog(fixture);
      expect(dialog.view()).toEqual(
        expect.objectContaining({ mode: 'fill', workItemId: 'install-task', visitId: 'iv1' }),
      );

      dialog.submitted.emit({ workItemId: 'install-task', visitId: 'iv1' });
      await settle(fixture);

      // The refresh addresses the resolved visit itself, and the step's next form opens.
      expect(api.calls).toEqual([`workItem:${ROOT}:install-task`, `visit:${ROOT}:install-exec`]);
      expect(dialog.visible()).toBe(true);
      expect(dialog.view()).toEqual(
        expect.objectContaining({ mode: 'fill', workItemId: 'install-task', visitId: 'iv2' }),
      );
    });

    it('previews a completed visit’s task from the grid without offering to fill it', async () => {
      api.answer(`workItem:${ROOT}:survey-task`, of(viewOf(survey())));

      const { fixture } = await render({
        openForm: 'fill',
        workItemId: 'survey-task',
        taskTypeOfWorkItem: true,
      });

      expect(formDialog(fixture).view()).toEqual(
        expect.objectContaining({
          mode: 'preview',
          workItemId: 'survey-task',
          answers: { meter: 'M-42' },
        }),
      );
    });

    it('a task the request itself owns opens the whole request, still on that task’s form', async () => {
      api.answer(
        `workItem:${ROOT}:root-task`,
        throwError(
          () =>
            new HttpErrorResponse({
              status: 404,
              error: { code: 'Workflow.Activity.NoTaskType', message: 'No task type.' },
            }),
        ),
      );
      api.answer(
        'details:' + ROOT,
        of({
          ...details(),
          activitySteps: [
            step('root-step', 'Approve', ROOT, [
              workItem('root-task', {
                workflowInstanceId: ROOT,
                selectedForm: {
                  formId: 'approve-form',
                  versionNo: 1,
                  schemaJson: null,
                  visitId: 'av1',
                  stepId: null,
                },
              }),
            ]),
          ],
        }),
      );

      const { fixture, el } = await render({
        openForm: 'fill',
        workItemId: 'root-task',
        taskTypeOfWorkItem: true,
      });

      expect(api.calls).toEqual([`workItem:${ROOT}:root-task`, 'details:' + ROOT]);
      expect(text(el, 'notice')).toContain('belongs to the request itself');
      expect(
        el.querySelector('[data-testid="request-steps"] [data-task="root-task"]'),
      ).not.toBeNull();
      expect(formDialog(fixture).view()).toEqual(
        expect.objectContaining({ mode: 'fill', workItemId: 'root-task', formId: 'approve-form' }),
      );
    });

    it('previews a completed visit’s unreached form blank, beside its real answers, with nothing to fill', async () => {
      api.answer(`visit:${ROOT}:survey-exec`, of(viewOf(surveyWithUnreachedForm())));
      const { fixture, el } = await render({ taskTypeExecutionId: 'survey-exec' });
      const surveyEl = visitEl(el, 'survey-exec');

      expect(surveyEl.querySelector('[data-testid="form-submitted"]')!.textContent).toContain(
        'M-42',
      );
      const pending = surveyEl.querySelectorAll('[data-testid="form-unsubmitted"]');
      expect([...pending].map((p) => p.getAttribute('data-active'))).toEqual(['false']);
      expect(surveyEl.querySelector('[data-testid="fill-form"]')).toBeNull();
      await click(fixture, pending[0]!, 'preview-unsubmitted');

      expect(formDialog(fixture).view()).toEqual(
        expect.objectContaining({
          mode: 'preview',
          workItemId: 'survey-task',
          formId: 'sign-form',
          versionNo: 3,
          schemaJson: SCHEMA_SIGN,
          answers: null,
        }),
      );
      expect(api.calls).toEqual([`visit:${ROOT}:survey-exec`]);
    });

    it('previews an unreached form for a follower who may not fill the step', async () => {
      api.answer(
        `visit:${ROOT}:install-exec`,
        of(viewOf(installationWithPreviews(SCHEMA_PHOTOS, false))),
      );
      const { fixture, el } = await render({ taskTypeExecutionId: 'install-exec' });
      const task = visitEl(el, 'install-exec').querySelector('[data-task="install-task"]')!;

      expect(task.querySelector('[data-testid="fill-form"]')).toBeNull();
      await click(
        fixture,
        task.querySelectorAll('[data-testid="form-unsubmitted"]')[1]!,
        'preview-unsubmitted',
      );

      expect(formDialog(fixture).view()).toEqual(
        expect.objectContaining({ mode: 'preview', formId: 'photo-form', answers: null }),
      );
    });

    it('an unknown or uncovered visit reads as an error, not as another visit', async () => {
      api.answer(
        `visit:${ROOT}:other`,
        throwError(
          () =>
            new HttpErrorResponse({
              status: 404,
              error: { code: 'Workflow.Activity.NotFound', message: 'Instance not found.' },
            }),
        ),
      );

      const { el } = await render({ taskTypeExecutionId: 'other' });

      expect(el.textContent).toContain('Instance not found.');
      expect(el.querySelector('[data-testid="selected-task-type"]')).toBeNull();
    });
  });

  describe('activity parameters', () => {
    it('shows what the activity type asked for when it was started', async () => {
      api.answer(
        'details:' + ROOT,
        of({
          ...details(),
          activity: {
            ...HEADER,
            parametersSchemaJson: JSON.stringify({
              elements: [{ type: 'text', data_name: 'meter_no' }],
            }),
            parametersJson: JSON.stringify({ meter_no: 'M-1' }),
          },
        }),
      );
      const { el } = await render();
      expect(el.querySelector('[data-testid="activity-parameters"]')).not.toBeNull();
      expect(el.querySelector('[data-testid="renderer-stub"]')).not.toBeNull();
    });

    it('shows no section when the type asked for none', async () => {
      const { el } = await render();
      expect(el.querySelector('[data-testid="activity-parameters"]')).toBeNull();
    });
  });

  describe('when the selection changes', () => {
    it('drops a late answer for the previous visit', async () => {
      const surveyAnswer = new Subject<ActivityTaskTypeView>();
      const installAnswer = new Subject<ActivityTaskTypeView>();
      api.answer(`visit:${ROOT}:survey-exec`, surveyAnswer);
      api.answer(`visit:${ROOT}:install-exec`, installAnswer);
      const { fixture, el } = await render({ taskTypeExecutionId: 'survey-exec' });

      fixture.componentRef.setInput('taskTypeExecutionId', 'install-exec');
      await settle(fixture);
      installAnswer.next(viewOf(installation()));
      surveyAnswer.next(viewOf(survey()));
      await settle(fixture);

      expect(el.querySelector('[data-visit="install-exec"]')).not.toBeNull();
      expect(el.querySelector('[data-visit="survey-exec"]')).toBeNull();
    });

    it('clears the previous request at once and ignores its late answer', async () => {
      const first = new Subject<ActivityDetails>();
      api.answer('details:' + ROOT, first);
      api.answer(
        'details:root-2',
        of({
          ...details([installation()]),
          activity: { ...HEADER, id: 'root-2', reference: 'REF-8' },
        }),
      );
      const { fixture, el } = await render();

      fixture.componentRef.setInput('instanceId', 'root-2');
      await settle(fixture);
      first.next(details());
      await settle(fixture);

      expect(el.textContent).toContain('REF-8');
      expect(el.querySelector('[data-visit="survey-exec"]')).toBeNull();
    });
  });
});

describe('visit helpers', () => {
  it('lists a step’s unfilled forms from what the task names, never inventing history', () => {
    const open = installation().steps[0]!.tasks[0]!.task;
    expect(pendingForms(open).map((f) => [f.formId, f.active])).toEqual([
      ['install-form', true],
      ['photo-form', false],
    ]);
    expect(pendingForms(SURVEY_TASK)).toEqual([]);
    const unanswered = workItem('done', {
      status: 'Completed',
      formSteps: null,
      formHistory: null,
    });
    expect(pendingForms(unanswered).map((f) => [f.formId, f.active])).toEqual([['form', false]]);
    expect(pendingForms(workItem('legacy', { selectedForm: null }))).toEqual([]);
  });

  it('takes an unreached form’s preview only from the same step, form and version', () => {
    const task = installationWithPreviews(SCHEMA_PHOTOS).steps[0]!.tasks[0]!.task;
    expect(pendingForms(task).map((f) => [f.formId, f.schemaJson])).toEqual([
      ['install-form', null],
      ['photo-form', SCHEMA_PHOTOS],
    ]);
    const moved = {
      ...task,
      formPreviews: [{ stepId: 'f2', formId: 'photo-form', versionNo: 9, schemaJson: 'other' }],
    };
    expect(pendingForms(moved)[1]!.schemaJson).toBeNull();
  });

  it('builds the owner hierarchy from call steps, and finds open tasks across visits', () => {
    const steps = installation().steps;
    expect(topSteps(steps).map((s) => s.stepExecutionId)).toEqual(['install-step', 'call-step']);
    expect(childSteps(steps, steps[1]!).map((s) => s.stepExecutionId)).toEqual(['nested-step']);

    const all = loadedSteps(details(), null);
    expect(all.map((s) => s.stepExecutionId)).toEqual([
      'survey-step',
      'install-step',
      'call-step',
      'nested-step',
    ]);
    expect(openStepTasks(all).map((o) => o.item.task.id)).toEqual(['install-task', 'nested-task']);
    expect(loadedSteps(null, viewOf(survey())).map((s) => s.stepExecutionId)).toEqual([
      'survey-step',
    ]);
  });
});

// The app reads the status catalog from the API; specs seed the same entries.
beforeEach(() => seedTestStatuses());
