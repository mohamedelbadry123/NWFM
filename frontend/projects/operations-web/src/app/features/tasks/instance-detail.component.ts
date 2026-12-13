import { DynamicFormRendererComponent } from '@nwfm/shared/components/dynamic-form/dynamic-form-renderer.component';
import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { ButtonModule } from 'primeng/button';
import { Checkbox } from 'primeng/checkbox';
import { DialogModule } from 'primeng/dialog';
import { InputText } from 'primeng/inputtext';
import { MessageModule } from 'primeng/message';
import { ProgressSpinner } from 'primeng/progressspinner';
import { Select } from 'primeng/select';
import { Tag } from 'primeng/tag';
import { Textarea } from 'primeng/textarea';
import { Observable, Subscription } from 'rxjs';
import { GeoMapComponent } from '@nwfm/shared/components/geo-map/geo-map.component';
import type { GeoPoint } from '@nwfm/shared/components/geo-map/google-maps.types';
import { OperationsApiService, apiErrorMessage } from '@ops/core/api/operations-api.service';
import {
  ActivityDetails,
  ActivityStep,
  ActivityStepTask,
  ActivityTaskTypeDetail,
  ActivityTaskTypeView,
  ActivityTaskTypeVisit,
  BusinessStatus,
  FormVisit,
  TaskField,
  TaskOutcome,
  WorkItem,
} from '@ops/core/api/operations.models';
import { AuthStore } from '@ops/core/auth/auth.store';
import { PERMISSIONS, mayDo } from '@ops/core/auth/permissions';
import { LocaleService } from '@ops/core/i18n/locale.service';
import { ToastService } from '@ops/core/notifications/toast.service';
import { AssignTeamDialogComponent } from './assign-team-dialog.component';
import { CancelInstanceDialogComponent } from './cancel-instance-dialog.component';
import { EditInstanceDialogComponent } from './edit-instance-dialog.component';
import { PRIORITIES } from './instance-fields.component';
import { LiveGraphComponent, MapSelection } from './live-graph.component';
import { MoreInfoPanelComponent } from './more-info-panel.component';
import {
  StepFormDialogComponent,
  StepFormResult,
  StepFormView,
} from './step-form-dialog.component';
import { resolveStepMapping } from './step-mapping';
import {
  TagSeverity,
  answerText,
  businessStatusName,
  distinctStatusName,
  newRequestId,
  schemaFields,
  isOpenTask,
  isSuccessStatus,
  statusSeverity,
  statusView,
  submitOutcome,
} from './task-display';

/** A task with the step it belongs to. */
export interface StepTask {
  item: ActivityStepTask;
  step: ActivityStep;
}

/** One submitted form of a step, ready to summarize and preview. */
export interface SubmittedForm {
  key: string;
  formId: string;
  versionNo: number;
  schemaJson: string | null;
  contextId: string;
  answers: Record<string, unknown>;
  submittedAt: string | null;
  routedTo: string | null;
}

/** A form of a task's step that has no submission yet: the active one (fillable) or one not reached. */
export interface PendingForm {
  key: string;
  name: string | null;
  formId: string;
  versionNo: number;
  /** The pinned version's schema, for a read-only preview; null when it is unavailable. */
  schemaJson: string | null;
  /** The task's active form: it can be previewed now, and filled by whoever may act. */
  active: boolean;
}

/** What a legacy (non Form Engine) step is being filled with. The request ID is kept until it succeeds. */
interface TaskDraft {
  requestId: string;
  comment: string;
  values: Record<string, unknown>;
}

/**
 * What the details show: the whole activity, one Task Type visit by its execution, or the visit owning a task
 * (a grid row), which the server resolves.
 */
export type DetailTarget =
  | { kind: 'activity' }
  | { kind: 'visit'; executionId: string }
  | { kind: 'workItem'; workItemId: string };

/** Every step a read carries: each visit's, then the request's own. */
export function loadedSteps(
  details: ActivityDetails | null,
  view: ActivityTaskTypeView | null,
): ActivityStep[] {
  if (view) return [...(view.taskType?.steps ?? []), ...(view.activitySteps ?? [])];
  return [...(details?.taskTypes.flatMap((t) => t.steps) ?? []), ...(details?.activitySteps ?? [])];
}

/** The tasks waiting on a person among those steps, oldest step first. */
export function openStepTasks(steps: readonly ActivityStep[]): StepTask[] {
  return steps.flatMap((step) =>
    step.tasks.filter((item) => isOpen(item.task)).map((item) => ({ item, step })),
  );
}

/** The steps at the top of an owner's hierarchy: those no listed call step started. */
export function topSteps(steps: readonly ActivityStep[]): ActivityStep[] {
  const ids = new Set(steps.map((s) => s.stepExecutionId));
  return steps.filter((s) => !s.parentStepExecutionId || !ids.has(s.parentStepExecutionId));
}

/** The steps a call step's run holds, in start order. */
export function childSteps(steps: readonly ActivityStep[], parent: ActivityStep): ActivityStep[] {
  return steps.filter((s) => s.parentStepExecutionId === parent.stepExecutionId);
}

/** Every form a task has submitted: each visit of a multi-step form, or its single form's answers. */
export function submittedForms(task: WorkItem): SubmittedForm[] {
  if (task.formHistory?.length) {
    return task.formHistory.map((visit: FormVisit) => ({
      key: visit.visitId,
      formId: visit.formId,
      versionNo: visit.versionNo,
      schemaJson: visit.schemaJson,
      contextId: `${task.id}:${visit.visitId}`,
      answers: visit.answers ?? {},
      submittedAt: visit.submittedAt,
      routedTo: null,
    }));
  }
  if (
    isSuccessStatus(task.status) &&
    task.selectedForm &&
    task.formValues &&
    Object.keys(task.formValues).length
  ) {
    return [
      {
        key: task.id,
        formId: task.selectedForm.formId,
        versionNo: task.selectedForm.versionNo,
        schemaJson: task.selectedForm.schemaJson,
        contextId: task.id,
        answers: task.formValues,
        submittedAt: task.completedAt,
        routedTo: null,
      },
    ];
  }
  return [];
}

/**
 * The forms of a task's step still without a submission: its active form while the task is open, then the step's
 * other forms no visit has answered. Nothing is invented: a form is listed only when the task names it.
 */
export function pendingForms(task: WorkItem): PendingForm[] {
  const answered = new Set((task.formHistory ?? []).map((v) => v.stepId));
  const submitted = submittedForms(task).length > 0;
  const result: PendingForm[] = [];
  const active = task.selectedForm;
  if (active && isOpen(task)) {
    result.push({
      key: 'active:' + (active.visitId ?? active.formId),
      name: task.formSteps?.find((s) => s.id === active.stepId)?.name ?? null,
      formId: active.formId,
      versionNo: active.versionNo,
      schemaJson: active.schemaJson,
      active: true,
    });
  } else if (active && !submitted && !task.formSteps?.length) {
    result.push({
      key: 'single:' + active.formId,
      name: null,
      formId: active.formId,
      versionNo: active.versionNo,
      schemaJson: active.schemaJson,
      active: false,
    });
  }
  for (const formStep of task.formSteps ?? []) {
    if (answered.has(formStep.id) || (isOpen(task) && formStep.id === active?.stepId)) continue;
    if (!task.formHistory?.length && submitted) continue;
    result.push({
      key: 'step:' + formStep.id,
      name: formStep.name,
      formId: formStep.formId,
      versionNo: formStep.versionNo,
      schemaJson: previewSchema(task, formStep),
      active: false,
    });
  }
  return result;
}

/**
 * The blank schema the server sent for a form step's pinned version, or null (unavailable). Only a preview of the
 * same step, form and version is used, so a step never previews another version than the one it is bound to.
 */
function previewSchema(
  task: WorkItem,
  formStep: { id: string; formId: string; versionNo: number },
): string | null {
  return (
    task.formPreviews?.find(
      (p) =>
        p.stepId === formStep.id &&
        p.formId === formStep.formId &&
        p.versionNo === formStep.versionNo,
    )?.schemaJson ?? null
  );
}

function isOpen(task: WorkItem): boolean {
  return isOpenTask(task.status);
}

/**
 * A field activity's details, all read from the workflow API: the whole activity (header, map, every Task Type
 * visit with its steps, forms and More Info, and the request's own steps), or one Task Type visit on its own with the
 * same header and map. Both render a visit with the same template, so a visit reads alike wherever it is opened.
 */
@Component({
  selector: 'ops-instance-detail',
  standalone: true,
  imports: [
    DatePipe,
    NgTemplateOutlet,
    FormsModule,
    ButtonModule,
    Checkbox,
    DialogModule,
    InputText,
    MessageModule,
    ProgressSpinner,
    Select,
    Tag,
    Textarea,
    DynamicFormRendererComponent,
    GeoMapComponent,
    LiveGraphComponent,
    MoreInfoPanelComponent,
    StepFormDialogComponent,
    EditInstanceDialogComponent,
    CancelInstanceDialogComponent,
    AssignTeamDialogComponent,
  ],
  templateUrl: './instance-detail.component.html',
  styles: `
    :host {
      display: block;
    }
    .ops-section-title {
      margin-bottom: 0.375rem;
      display: flex;
      align-items: center;
      gap: 0.5rem;
      font-size: 0.75rem;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.025em;
      color: var(--p-text-muted-color);
    }
    .ops-fact {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 1rem;
      padding: 0.375rem 0;
      border-bottom: 1px dashed var(--app-border);
    }
    .ops-fact > span:first-child {
      flex-shrink: 0;
      color: var(--p-text-muted-color);
    }
    .ops-fact > span:last-child {
      text-align: end;
      font-weight: 500;
    }
    .ops-fact-last {
      border-bottom: 0;
    }
    .ops-current {
      border-inline-start: 3px solid var(--p-primary-color);
    }
    .ops-nested {
      margin-inline-start: 1.25rem;
      border-inline-start: 2px dashed var(--app-border);
      padding-inline-start: 0.75rem;
    }
  `,
})
export class InstanceDetailComponent {
  protected readonly locale = inject(LocaleService);
  private readonly api = inject(OperationsApiService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  private readonly store = inject(AuthStore);

  /** The field activity: always the root request's ID. */
  readonly instanceId = input.required<string>();
  /** The reference the grid showed, when known, until the activity arrives. */
  readonly reference = input<string | null>(null);
  /** Inside the tasks dialog: offers the full-page view. */
  readonly embedded = input(false);
  /** Open the named (or the first actionable) step's form as soon as the request loads (the grid's row menu). */
  readonly openForm = input<'fill' | 'preview' | null>(null);
  /** The task the grid row named: its form is the one opened, never another current task's. */
  readonly workItemId = input<string | null>(null);
  /**
   * Show one Task Type visit instead of the whole activity: by its execution ID, or (with `workItemId`) the visit
   * owning that task, resolved by the server. A task the request itself owns falls back to the whole activity.
   */
  readonly taskTypeExecutionId = input<string | null>(null);
  readonly taskTypeOfWorkItem = input(false);
  /** Something was recorded: an outcome, a comment, a team, an edit or a cancellation. */
  readonly changed = output<void>();

  protected readonly target = signal<DetailTarget>({ kind: 'activity' });
  protected readonly details = signal<ActivityDetails | null>(null);
  protected readonly view = signal<ActivityTaskTypeView | null>(null);
  protected readonly error = signal('');
  protected readonly notice = signal('');
  protected readonly busyTask = signal<string | null>(null);
  /** Visits expanded in the activity view, by execution; kept across refreshes. */
  protected readonly expanded = signal<ReadonlySet<string>>(new Set());
  /** Visits whose More Info is folded away; open by default. */
  protected readonly moreInfoClosed = signal<ReadonlySet<string>>(new Set());
  protected readonly mapVisible = signal(false);
  private readonly drafts = new Map<string, TaskDraft>();
  private pendingOpen: { mode: 'fill' | 'preview'; workItemId: string | null } | null = null;
  /** After a submit that opened the step's next form, reopen the popup on it. */
  private followVisit: { workItemId: string; previousVisit: string | null } | null = null;
  /** The latest read: an answer to an earlier one (another request, visit or target) is dropped. */
  private loadSeq = 0;
  private loading: Subscription | null = null;
  private expandedFor: string | null = null;

  protected readonly formVisible = signal(false);
  protected readonly formView = signal<StepFormView | null>(null);
  protected readonly editVisible = signal(false);
  protected readonly cancelVisible = signal(false);
  protected readonly assignVisible = signal(false);
  protected readonly assignTarget = signal<{ id: string; name: string } | null>(null);

  protected readonly canAssign = computed(() => mayDo(this.store, PERMISSIONS.assignTasks));

  protected readonly mode = computed(() => (this.view() ? 'taskType' : 'activity'));
  protected readonly activity = computed(
    () => this.view()?.activity ?? this.details()?.activity ?? null,
  );
  protected readonly map = computed(() => this.view()?.map ?? this.details()?.map ?? null);
  protected readonly selectedType = computed(() => this.view()?.taskType ?? null);
  protected readonly taskTypes = computed(() => this.details()?.taskTypes ?? []);
  /** What the activity type asked for when it was started: the schema it was filled against and the answers, or null when it asked for none. */
  protected readonly parameters = computed<{
    definition: Record<string, unknown>;
    answers: Record<string, unknown>;
  } | null>(() => {
    const activity = this.activity();
    if (!activity?.parametersSchemaJson) return null;
    try {
      return {
        definition: JSON.parse(activity.parametersSchemaJson) as Record<string, unknown>,
        answers: activity.parametersJson
          ? (JSON.parse(activity.parametersJson) as Record<string, unknown>)
          : {},
      };
    } catch {
      return null;
    }
  });

  protected readonly activitySteps = computed(() => this.details()?.activitySteps ?? []);
  protected readonly currentVisits = computed<ActivityTaskTypeVisit[]>(
    () =>
      this.view()?.currentTaskTypes ??
      this.taskTypes()
        .map((t) => t.visit)
        .filter((v) => v.isCurrent),
  );
  protected readonly currentVisitNames = computed(() =>
    this.currentVisits()
      .map((v) => this.visitName(v))
      .join(', '),
  );

  private readonly steps = computed(() => loadedSteps(this.details(), this.view()));
  protected readonly openTasks = computed(() => openStepTasks(this.steps()));

  /** The map's focus in the Task Type view: the selected visit, with its own status. */
  protected readonly mapSelection = computed<MapSelection | null>(() => {
    const type = this.selectedType();
    return type
      ? {
          nodeKey: type.visit.nodeKey,
          label: this.visitName(type.visit),
          status: this.label(type.visit.status),
          isCurrent: type.visit.isCurrent,
        }
      : null;
  });

  protected readonly currentStepsText = computed(() =>
    [...new Set(this.openTasks().map((o) => o.step.name))].join(', '),
  );

  protected readonly currentHolders = computed(() =>
    [
      ...new Set(
        this.openTasks()
          .map((o) => o.item.claimedByName || o.item.assignedTeamName || o.item.assignedTo)
          .filter((n): n is string => !!n),
      ),
    ].join(', '),
  );

  protected readonly referenceText = computed(
    () =>
      this.activity()?.reference ||
      this.reference() ||
      '#' + (this.activity()?.id ?? this.instanceId()).slice(0, 8),
  );

  protected readonly point = computed<GeoPoint | null>(() => {
    const activity = this.activity();
    return activity?.latitude != null && activity.longitude != null
      ? { lat: activity.latitude, lng: activity.longitude, address: activity.address }
      : null;
  });

  /** The earliest due time among the open tasks. */
  protected readonly nextDue = computed(
    () =>
      this.openTasks()
        .map((o) => o.item.task.dueAt)
        .filter((d): d is string => !!d)
        .sort()[0] ?? null,
  );

  protected readonly overdue = computed(() =>
    this.openTasks().some((o) => this.isOverdue(o.item.task.dueAt)),
  );

  protected readonly waitingForMe = computed(() => this.openTasks().some((o) => o.item.canAct));

  constructor() {
    effect(() => {
      const id = this.instanceId();
      const executionId = this.taskTypeExecutionId();
      const workItemId = this.workItemId();
      const byWorkItem = this.taskTypeOfWorkItem();
      untracked(() => {
        const mode = this.openForm();
        this.pendingOpen = mode ? { mode, workItemId } : null;
        this.followVisit = null;
        this.drafts.clear();
        this.expanded.set(new Set());
        this.expandedFor = null;
        this.notice.set('');
        this.show(
          executionId
            ? { kind: 'visit', executionId }
            : byWorkItem && workItemId
              ? { kind: 'workItem', workItemId }
              : { kind: 'activity' },
          id,
        );
      });
    });
    inject(DestroyRef).onDestroy(() => this.loading?.unsubscribe());
  }

  protected t(en: string, ar: string): string {
    return this.locale.t(en, ar);
  }

  protected label(status: string): string {
    return statusView(status, this.locale.locale()).label;
  }

  protected severity(status: string): TagSeverity {
    return statusSeverity(status);
  }

  /** A business status in the reader's language, or null when the workflow sets none. */
  protected statusName(status: BusinessStatus | null | undefined): string | null {
    return businessStatusName(status, this.locale.locale());
  }

  /** The business status to show beside an engine status, or null when it would just repeat it. */
  protected extraStatus(
    status: BusinessStatus | null | undefined,
    engineStatus: string,
  ): string | null {
    return distinctStatusName(this.statusName(status), this.label(engineStatus));
  }

  protected visitName(visit: ActivityTaskTypeVisit): string {
    return visit.visit > 1
      ? `${visit.name} · ${this.t('visit', 'زيارة')} ${visit.visit}`
      : visit.name;
  }

  protected priorityLabel(priority: string): string {
    const known = PRIORITIES.find((p) => p.value === priority);
    return known ? this.t(known.en, known.ar) : priority;
  }

  protected prioritySeverity(priority: string): TagSeverity {
    return (PRIORITIES.find((p) => p.value === priority)?.severity ?? 'secondary') as TagSeverity;
  }

  protected outcomeSeverity(action: string): TagSeverity {
    return /reject|return|decline|cancel/i.test(action) ? 'danger' : 'success';
  }

  protected outcomeName(task: WorkItem): string {
    const outcome = (task.availableOutcomes ?? []).find((o) => o.outcomeKey === task.actionTaken);
    return outcome ? this.locale.name(outcome.name, outcome.nameAr) : (task.actionTaken ?? '');
  }

  protected refresh(): void {
    this.error.set('');
    this.reload();
  }

  /** One visit on its own, from its panel in the activity view. */
  protected openVisit(executionId: string): void {
    this.pendingOpen = null;
    this.followVisit = null;
    this.notice.set('');
    this.show({ kind: 'visit', executionId }, this.instanceId());
  }

  /** Back from one visit to the whole activity, with that visit expanded. */
  protected openActivity(): void {
    const visit = this.selectedType()?.visit.executionId;
    this.pendingOpen = null;
    this.followVisit = null;
    this.notice.set('');
    if (visit) this.expanded.update((set) => new Set(set).add(visit));
    this.show({ kind: 'activity' }, this.instanceId());
  }

  protected openFullPage(): void {
    const visit = this.selectedType()?.visit.executionId;
    this.router.navigate(
      visit
        ? ['/instances', this.instanceId(), 'task-types', visit]
        : ['/instances', this.instanceId()],
    );
  }

  protected isExpanded(executionId: string): boolean {
    return this.expanded().has(executionId);
  }

  protected toggleVisit(executionId: string): void {
    this.expanded.update((set) => {
      const next = new Set(set);
      if (!next.delete(executionId)) next.add(executionId);
      return next;
    });
  }

  protected moreInfoOpen(executionId: string): boolean {
    return !this.moreInfoClosed().has(executionId);
  }

  protected toggleMoreInfo(executionId: string): void {
    this.moreInfoClosed.update((set) => {
      const next = new Set(set);
      if (!next.delete(executionId)) next.add(executionId);
      return next;
    });
  }

  protected levelLabel(level: string): string {
    const labels: Record<string, [string, string]> = {
      Cluster: ['Cluster', 'القطاع'],
      Cbu: ['CBU', 'وحدة الأعمال'],
      Branch: ['Branch', 'الفرع'],
      OperationArea: ['Operation area', 'منطقة التشغيل'],
    };
    const known = labels[level];
    return known ? this.t(known[0], known[1]) : level;
  }

  protected choiceOptions(field: TaskField): { label: string; value: string }[] {
    return field.choices
      ? field.choices.map((c) => ({
          label: this.locale.name(c.labelEn, c.labelAr),
          value: c.value,
        }))
      : (field.options ?? []).map((o) => ({ label: o, value: o }));
  }

  /** A step's name, for a form routed to another step of the same work. */
  protected stepName(nodeKey: string): string {
    return this.steps().find((s) => s.nodeKey === nodeKey)?.name ?? nodeKey;
  }

  protected topSteps(steps: readonly ActivityStep[]): ActivityStep[] {
    return topSteps(steps);
  }

  protected childSteps(steps: readonly ActivityStep[], parent: ActivityStep): ActivityStep[] {
    return childSteps(steps, parent);
  }

  protected instructions(task: {
    instructionsEn: string | null;
    instructionsAr: string | null;
  }): string | null {
    return task.instructionsEn || task.instructionsAr
      ? this.locale.name(task.instructionsEn, task.instructionsAr)
      : null;
  }

  protected isOverdue(dueAt: string | null): boolean {
    return !!dueAt && new Date(dueAt).getTime() < Date.now();
  }

  protected isOpen(task: WorkItem): boolean {
    return isOpen(task);
  }

  protected outcomes(list: TaskOutcome[] | null): TaskOutcome[] {
    return (list ?? []).filter((o) => o.isActive).sort((a, b) => a.sortOrder - b.sortOrder);
  }

  protected isNegative(outcome: TaskOutcome): boolean {
    return /reject|return|decline|cancel/i.test(outcome.outcomeKey);
  }

  protected inputType(field: TaskField): string {
    return field.type === 'number'
      ? 'number'
      : field.type === 'date'
        ? 'date'
        : field.type === 'email'
          ? 'email'
          : 'text';
  }

  protected toNumber(value: unknown): number | null {
    return value === '' || value === null || value === undefined ? null : Number(value);
  }

  protected formTitle(schemaJson: string | null, fallback?: string | null): string {
    if (!schemaJson) return fallback || this.t('Form', 'النموذج');
    try {
      const schema = JSON.parse(schemaJson) as { name_en?: string; name_ar?: string };
      return this.locale.name(schema.name_en, schema.name_ar);
    } catch {
      return fallback || this.t('Form', 'النموذج');
    }
  }

  /** Every form a task has submitted, with where a routing rule sent the work next. */
  protected submittedFormsOf(task: WorkItem): SubmittedForm[] {
    const forms = submittedForms(task);
    const history = task.formHistory ?? [];
    return forms.map((form, i) => ({
      ...form,
      routedTo: history[i] ? this.routeText(task, history[i]) : null,
    }));
  }

  protected pendingFormsOf(task: WorkItem): PendingForm[] {
    return pendingForms(task);
  }

  /** Label/value pairs of an answer set, in the form's own order; unknown keys last. */
  protected answerEntries(form: SubmittedForm): { key: string; label: string; value: string }[] {
    const lang = this.locale.locale();
    const fields = schemaFields(form.schemaJson);
    const known = new Set(fields.map((f) => f.key));
    return [
      ...fields
        .filter((f) => f.key in form.answers)
        .map((f) => ({
          key: f.key,
          label: this.locale.name(f.labelEn, f.labelAr),
          value: answerText(form.answers[f.key], lang),
        })),
      ...Object.keys(form.answers)
        .filter((k) => !known.has(k))
        .map((k) => ({ key: k, label: k, value: answerText(form.answers[k], lang) })),
    ];
  }

  protected openFill(open: StepTask): void {
    const task = open.item.task;
    const selected = task.selectedForm;
    if (!selected || !open.item.canAct || !isOpen(task)) return;
    const visitId = selected.visitId ?? task.formVisitId ?? null;
    this.formView.set({
      mode: 'fill',
      workItemId: task.id,
      stepName: open.step.name,
      formId: selected.formId,
      versionNo: selected.versionNo,
      schemaJson: selected.schemaJson,
      contextId: visitId ? `${task.id}:${visitId}` : task.id,
      visitId,
      answers: task.formValues ?? null,
      mapping: resolveStepMapping(
        {
          formId: selected.formId,
          versionNo: selected.versionNo,
          visitId,
          stepId: selected.stepId,
        },
        task.mappingSnapshot,
      ),
      outcome: submitOutcome(task.availableOutcomes),
    });
    this.formVisible.set(true);
  }

  /** The active form read-only: what is already there and what is still unfilled. */
  protected openPreviewActive(open: StepTask): void {
    const task = open.item.task;
    const selected = task.selectedForm;
    if (!selected) return;
    const visitId = selected.visitId ?? task.formVisitId ?? null;
    this.formView.set({
      mode: 'preview',
      workItemId: task.id,
      stepName: open.step.name,
      formId: selected.formId,
      versionNo: selected.versionNo,
      schemaJson: selected.schemaJson,
      contextId: visitId ? `${task.id}:${visitId}` : task.id,
      visitId,
      answers: task.formValues ?? null,
      mapping: null,
      outcome: null,
    });
    this.formVisible.set(true);
  }

  /**
   * A form with no submission, read-only. The active form shows what the task already holds; any other form is the
   * blank version it is bound to: no answers are carried over and nothing can be filled or submitted from here.
   */
  protected openPreviewPending(task: WorkItem, stepName: string, form: PendingForm): void {
    if (!form.schemaJson) return;
    this.formView.set({
      mode: 'preview',
      workItemId: task.id,
      stepName,
      formId: form.formId,
      versionNo: form.versionNo,
      schemaJson: form.schemaJson,
      contextId: task.id,
      visitId: null,
      answers: form.active ? (task.formValues ?? null) : null,
      mapping: null,
      outcome: null,
    });
    this.formVisible.set(true);
  }

  protected openPreview(task: WorkItem, stepName: string, form: SubmittedForm): void {
    this.formView.set({
      mode: 'preview',
      workItemId: task.id,
      stepName,
      formId: form.formId,
      versionNo: form.versionNo,
      schemaJson: form.schemaJson,
      contextId: form.contextId,
      visitId: null,
      answers: form.answers,
      mapping: null,
      outcome: null,
      submittedAt: form.submittedAt,
    });
    this.formVisible.set(true);
  }

  protected formSubmitted(result: StepFormResult): void {
    this.formVisible.set(false);
    this.followVisit = { workItemId: result.workItemId, previousVisit: result.visitId };
    this.toast.success(this.t('Form submitted.', 'أُرسل النموذج.'));
    this.reload();
    this.changed.emit();
  }

  protected openAssign(open: StepTask): void {
    this.assignTarget.set({ id: open.item.task.id, name: open.step.name });
    this.assignVisible.set(true);
  }

  protected teamChanged(): void {
    this.toast.success(this.t('Assigned to the team.', 'أُسندت إلى الفريق.'));
    this.reload();
    this.changed.emit();
  }

  protected clearTeam(workItemId: string): void {
    if (this.busyTask()) return;
    this.busyTask.set(workItemId);
    this.api.clearTeam(workItemId, newRequestId()).subscribe({
      next: () => {
        this.busyTask.set(null);
        this.toast.success(this.t('Returned to its pool.', 'أعيدت إلى مجموعتها.'));
        this.reload();
        this.changed.emit();
      },
      error: (e) => {
        this.busyTask.set(null);
        this.toast.error(
          apiErrorMessage(e, this.t('The task could not be returned.', 'تعذرت إعادة المهمة.')),
        );
      },
    });
  }

  protected mainChanged(): void {
    this.toast.success(this.t('Request updated.', 'تم تحديث الطلب.'));
    this.reload();
    this.changed.emit();
  }

  protected draftFor(workItemId: string): TaskDraft {
    let draft = this.drafts.get(workItemId);
    if (!draft) {
      draft = { requestId: newRequestId(), comment: '', values: {} };
      this.drafts.set(workItemId, draft);
    }
    return draft;
  }

  /** Completes a step without a Form Engine form, with its legacy simple fields if it has any. */
  protected act(task: WorkItem, outcome: TaskOutcome): void {
    const workItemId = task.id;
    const draft = this.draftFor(workItemId);
    const needsComment = outcome.requiresComment || /reject/i.test(outcome.outcomeKey);
    if (needsComment && !draft.comment.trim()) {
      this.toast.error(this.t('Add a comment for this outcome.', 'أضف تعليقاً لهذه النتيجة.'));
      return;
    }
    const fields = task.formFields ?? [];
    const missing = fields.filter(
      (f) =>
        f.required &&
        f.type !== 'checkbox' &&
        f.type !== 'boolean' &&
        (draft.values[f.key] === undefined ||
          draft.values[f.key] === null ||
          draft.values[f.key] === ''),
    );
    if (missing.length) {
      this.toast.error(
        this.t('Fill in the required fields: ', 'أكمل الحقول المطلوبة: ') +
          missing.map((f) => this.locale.name(f.labelEn, f.labelAr)).join(', '),
      );
      return;
    }
    const values = Object.fromEntries(
      Object.entries(draft.values).filter(([, v]) => v !== undefined && v !== null && v !== ''),
    );
    this.run(
      workItemId,
      this.api.act(workItemId, {
        requestId: draft.requestId,
        action: outcome.outcomeKey,
        comment: draft.comment.trim() || null,
        formValues: Object.keys(values).length ? values : null,
        formVisitId: null,
      }),
      this.t('Task completed.', 'اكتملت المهمة.'),
    );
  }

  protected comment(workItemId: string): void {
    const draft = this.draftFor(workItemId);
    if (!draft.comment.trim()) return;
    this.run(
      workItemId,
      this.api.comment(workItemId, draft.requestId, draft.comment.trim()),
      this.t('Comment added.', 'أُضيف التعليق.'),
    );
  }

  private routeText(task: WorkItem, visit: FormVisit): string | null {
    const destination = visit.destination;
    if (!destination || !visit.ruleId) return null;
    if (destination.kind === 'Form') {
      const step = task.formSteps?.find((s) => s.id === destination.target);
      return step ? this.t('Routed to ', 'وُجّه إلى ') + step.name : null;
    }
    if (destination.kind === 'Activity' && destination.target)
      return this.t('Routed to ', 'وُجّه إلى ') + this.stepName(destination.target);
    return null;
  }

  private run(
    workItemId: string,
    request: ReturnType<OperationsApiService['comment']>,
    success: string,
  ): void {
    if (this.busyTask()) return;
    this.busyTask.set(workItemId);
    request.subscribe({
      next: () => {
        this.busyTask.set(null);
        this.drafts.delete(workItemId);
        this.toast.success(success);
        this.reload();
        this.changed.emit();
      },
      error: (e) => {
        this.busyTask.set(null);
        this.toast.error(
          apiErrorMessage(e, this.t('The action could not be completed.', 'تعذر تنفيذ الإجراء.')),
        );
      },
    });
  }

  /** Switches to a target and reads it; whatever the previous target showed is cleared first. */
  private show(target: DetailTarget, id: string): void {
    this.target.set(target);
    this.details.set(null);
    this.view.set(null);
    this.error.set('');
    this.load(id);
  }

  /** Reads the current target again, keeping what is shown until the answer arrives. */
  private reload(): void {
    this.load(this.instanceId());
  }

  private load(id: string): void {
    const target = this.target();
    const seq = ++this.loadSeq;
    this.loading?.unsubscribe();
    const fresh = () => seq === this.loadSeq && id === this.instanceId();
    const fail = (e: unknown) => {
      if (!fresh()) return;
      this.error.set(
        apiErrorMessage(
          e,
          this.t(
            'This request could not be loaded, or it is outside your coverage.',
            'تعذر تحميل هذا الطلب، أو أنه خارج نطاقك.',
          ),
        ),
      );
    };
    if (target.kind === 'activity') {
      this.loading = this.api.activityDetails(id).subscribe({
        next: (details) => {
          if (!fresh()) return;
          this.error.set('');
          this.view.set(null);
          this.details.set(details);
          this.expandDefaults(id, details);
          this.afterLoad(seq);
        },
        error: fail,
      });
      return;
    }
    const read: Observable<ActivityTaskTypeView> = this.api.taskTypeView(
      id,
      target.kind === 'visit' ? { visitId: target.executionId } : { workItemId: target.workItemId },
    );
    this.loading = read.subscribe({
      next: (view) => {
        if (!fresh()) return;
        this.error.set('');
        this.details.set(null);
        this.view.set(view);
        // Later refreshes address the resolved visit itself.
        if (target.kind === 'workItem' && view.taskType)
          this.target.set({ kind: 'visit', executionId: view.taskType.visit.executionId });
        this.afterLoad(seq);
      },
      error: (e: unknown) => {
        if (!fresh()) return;
        // A task the request itself owns belongs to no Task Type: show the whole activity, its form still opens.
        if (
          target.kind === 'workItem' &&
          e instanceof HttpErrorResponse &&
          (e.error as { code?: string } | null)?.code === 'Workflow.Activity.NoTaskType'
        ) {
          this.notice.set(
            this.t(
              'This task belongs to the request itself, not to a task type, so the whole request is shown.',
              'هذه المهمة تخص الطلب نفسه وليست ضمن نوع مهمة، لذا يُعرض الطلب كاملاً.',
            ),
          );
          this.target.set({ kind: 'activity' });
          this.load(id);
          return;
        }
        fail(e);
      },
    });
  }

  /** On a request's first read, the current visits (and the one holding the asked-for task) start expanded. */
  private expandDefaults(id: string, details: ActivityDetails): void {
    if (this.expandedFor === id) return;
    this.expandedFor = id;
    const wanted = this.pendingOpen?.workItemId;
    const open = details.taskTypes
      .filter(
        (t) =>
          t.visit.isCurrent ||
          (!!wanted && t.steps.some((s) => s.tasks.some((i) => i.task.id === wanted))),
      )
      .map((t) => t.visit.executionId);
    this.expanded.update((set) => new Set([...set, ...open]));
  }

  /** Reopens the popup on a step's next form, or opens the form the grid asked for. */
  private afterLoad(seq: number): void {
    const follow = this.followVisit;
    this.followVisit = null;
    if (follow) {
      this.withTask(follow.workItemId, seq, (found) => {
        const open = found && isOpen(found.item.task) ? found : null;
        const visit = open?.item.task.selectedForm?.visitId ?? null;
        if (open && open.item.canAct && visit && visit !== follow.previousVisit) {
          this.toast.success(
            this.t('The next form of this step is ready.', 'النموذج التالي لهذه الخطوة جاهز.'),
          );
          this.openFill(open);
        }
      });
      return;
    }
    const wanted = this.pendingOpen;
    this.pendingOpen = null;
    if (!wanted) return;
    if (wanted.workItemId) {
      this.withTask(wanted.workItemId, seq, (found) => {
        if (found) this.openRequested(found, wanted.mode);
      });
      return;
    }
    const withForm = this.openTasks().filter((o) => o.item.task.selectedForm);
    const target = withForm.find((o) => o.item.canAct) ?? withForm[0];
    if (!target) return;
    if (wanted.mode === 'fill' && target.item.canAct) this.openFill(target);
    else this.openPreviewActive(target);
  }

  /**
   * The named task with its step: from the loaded read when it holds it, otherwise by the task's own read (a task
   * outside what is shown), which never changes the panels.
   */
  private withTask(workItemId: string, seq: number, then: (found: StepTask | null) => void): void {
    const loaded = this.steps()
      .flatMap((step) => step.tasks.map((item) => ({ item, step })))
      .find((o) => o.item.task.id === workItemId);
    if (loaded) {
      then(loaded);
      return;
    }
    const id = this.instanceId();
    this.api.taskForm(workItemId).subscribe({
      next: (step) => {
        if (seq !== this.loadSeq || id !== this.instanceId()) return;
        const item = step.tasks.find((t) => t.task.id === workItemId);
        then(item ? { item, step } : null);
      },
      error: (e) => {
        if (seq !== this.loadSeq || id !== this.instanceId()) return;
        this.toast.error(
          apiErrorMessage(e, this.t('This task could not be loaded.', 'تعذر تحميل هذه المهمة.')),
        );
      },
    });
  }

  /** The grid's Fill form / Preview form on exactly that task: its active form, else its last submitted one. */
  private openRequested(target: StepTask, mode: 'fill' | 'preview'): void {
    const task = target.item.task;
    if (isOpen(task) && task.selectedForm) {
      if (mode === 'fill' && target.item.canAct) this.openFill(target);
      else this.openPreviewActive(target);
      return;
    }
    const submitted = this.submittedFormsOf(task).slice(-1)[0];
    if (submitted) this.openPreview(task, target.step.name, submitted);
  }

  /** The Task Type's own name and description, in the reader's language. */
  protected typeInfo(
    type: ActivityTaskTypeDetail,
  ): { name: string; description: string | null } | null {
    const info = type.taskType;
    if (!info) return null;
    return {
      name: this.locale.name(info.nameEn, info.nameAr),
      description:
        info.descriptionEn || info.descriptionAr
          ? this.locale.name(info.descriptionEn, info.descriptionAr)
          : null,
    };
  }
}
