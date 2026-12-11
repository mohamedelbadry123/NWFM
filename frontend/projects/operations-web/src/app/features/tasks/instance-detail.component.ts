import { DatePipe } from '@angular/common';
import {
  Component,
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
import { InputText } from 'primeng/inputtext';
import { MessageModule } from 'primeng/message';
import { ProgressSpinner } from 'primeng/progressspinner';
import { Select } from 'primeng/select';
import { Tag } from 'primeng/tag';
import { Textarea } from 'primeng/textarea';
import { forkJoin } from 'rxjs';
import { GeoMapComponent } from '@nwfm/shared/components/geo-map/geo-map.component';
import type { GeoPoint } from '@nwfm/shared/components/geo-map/google-maps.types';
import { OperationsApiService, apiErrorMessage } from '@ops/core/api/operations-api.service';
import {
  ActivityCurrentTaskType,
  ActivityOverview,
  ActivityStep,
  ActivityStepTask,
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
import { LiveGraphComponent } from './live-graph.component';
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
  newRequestId,
  schemaFields,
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
interface SubmittedForm {
  key: string;
  formId: string;
  versionNo: number;
  schemaJson: string | null;
  contextId: string;
  answers: Record<string, unknown>;
  submittedAt: string | null;
  routedTo: string | null;
}

/** What a legacy (non Form Engine) step is being filled with. The request ID is kept until it succeeds. */
interface TaskDraft {
  requestId: string;
  comment: string;
  values: Record<string, unknown>;
}

/**
 * The steps the page works on: the sole current Task Type's steps in this visit, then the open steps the request
 * itself owns. With several Task Types current there is no Task Type panel, so only the request's own steps remain.
 */
export function workedSteps(current: ActivityCurrentTaskType | null): ActivityStep[] {
  return [...(current?.currentTaskType?.steps ?? []), ...(current?.activitySteps ?? [])];
}

/** The tasks waiting on a person among those steps, oldest step first. */
export function openStepTasks(steps: readonly ActivityStep[]): StepTask[] {
  return steps.flatMap((step) =>
    step.tasks
      .filter((item) => item.task.status === 'Pending' || item.task.status === 'Claimed')
      .map((item) => ({ item, step })),
  );
}

/**
 * A field activity's details from the workflow API's two activity reads: the overview (identity, status, location,
 * the Task Types visited so far and the main workflow map) and the current Task Type (its steps, forms and actions).
 */
@Component({
  selector: 'ops-instance-detail',
  standalone: true,
  imports: [
    DatePipe,
    FormsModule,
    ButtonModule,
    Checkbox,
    InputText,
    MessageModule,
    ProgressSpinner,
    Select,
    Tag,
    Textarea,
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
  /** Open the current step's form as soon as the request loads (from the grid's row menu). */
  readonly openForm = input<'fill' | 'preview' | null>(null);
  /** The task the grid row named: its form is the one opened, never another current task's. */
  readonly workItemId = input<string | null>(null);
  /** Something was recorded: an outcome, a comment, a team, an edit or a cancellation. */
  readonly changed = output<void>();

  protected readonly overview = signal<ActivityOverview | null>(null);
  protected readonly current = signal<ActivityCurrentTaskType | null>(null);
  protected readonly error = signal('');
  protected readonly busyTask = signal<string | null>(null);
  protected readonly moreInfoOpen = signal(true);
  private readonly drafts = new Map<string, TaskDraft>();
  private pendingOpen: { mode: 'fill' | 'preview'; workItemId: string | null } | null = null;
  /** After a submit that opened the step's next form, reopen the popup on it. */
  private followVisit: { workItemId: string; previousVisit: string | null } | null = null;

  protected readonly formVisible = signal(false);
  protected readonly formView = signal<StepFormView | null>(null);
  protected readonly editVisible = signal(false);
  protected readonly cancelVisible = signal(false);
  protected readonly assignVisible = signal(false);
  protected readonly assignTarget = signal<{ id: string; name: string } | null>(null);

  protected readonly canAssign = computed(() => mayDo(this.store, PERMISSIONS.assignTasks));

  /** The most recent header: the current-work read is the later of the two. */
  protected readonly activity = computed(
    () => this.current()?.activity ?? this.overview()?.activity ?? null,
  );
  protected readonly currentState = computed(
    () => this.current()?.currentState ?? this.overview()?.currentState ?? 'None',
  );
  protected readonly currentType = computed(() => this.current()?.currentTaskType ?? null);
  protected readonly visits = computed(() => this.overview()?.taskTypes ?? []);
  protected readonly activeVisits = computed(() => this.visits().filter((v) => v.isCurrent));
  protected readonly activeVisitNames = computed(() =>
    this.activeVisits()
      .map((v) => this.visitName(v))
      .join(', '),
  );

  private readonly steps = computed(() => workedSteps(this.current()));
  protected readonly openTasks = computed(() => openStepTasks(this.steps()));

  /** Steps of this visit (and the request's own) that recorded a completed task, oldest first. */
  protected readonly completedSteps = computed(() =>
    this.steps()
      .flatMap((step) =>
        step.tasks
          .filter((item) => item.task.status === 'Completed')
          .map((item) => ({ item, step })),
      )
      .sort((a, b) => (a.item.task.completedAt ?? '').localeCompare(b.item.task.completedAt ?? '')),
  );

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
      untracked(() => {
        this.overview.set(null);
        this.current.set(null);
        this.drafts.clear();
        const mode = this.openForm();
        this.pendingOpen = mode ? { mode, workItemId: this.workItemId() } : null;
        this.load(id);
      });
    });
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
    this.load(this.instanceId());
  }

  protected openFullPage(): void {
    this.router.navigate(['/instances', this.instanceId()]);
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

  protected formTitle(schemaJson: string | null): string {
    if (!schemaJson) return this.t('Form', 'النموذج');
    try {
      const schema = JSON.parse(schemaJson) as { name_en?: string; name_ar?: string };
      return this.locale.name(schema.name_en, schema.name_ar);
    } catch {
      return this.t('Form', 'النموذج');
    }
  }

  /** Every form a task has submitted: each visit of a multi-step form, or its single form's answers. */
  protected submittedFormsOf(task: WorkItem): SubmittedForm[] {
    if (task.formHistory?.length) {
      return task.formHistory.map((visit: FormVisit) => ({
        key: visit.visitId,
        formId: visit.formId,
        versionNo: visit.versionNo,
        schemaJson: visit.schemaJson,
        contextId: `${task.id}:${visit.visitId}`,
        answers: visit.answers ?? {},
        submittedAt: visit.submittedAt,
        routedTo: this.routeText(task, visit),
      }));
    }
    if (
      task.status === 'Completed' &&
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
    if (!selected) return;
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

  /** The active form read-only: what is already there, before anyone fills it. */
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
    this.load(this.instanceId());
    this.changed.emit();
  }

  protected openAssign(open: StepTask): void {
    this.assignTarget.set({ id: open.item.task.id, name: open.step.name });
    this.assignVisible.set(true);
  }

  protected teamChanged(): void {
    this.toast.success(this.t('Assigned to the team.', 'أُسندت إلى الفريق.'));
    this.load(this.instanceId());
    this.changed.emit();
  }

  protected clearTeam(workItemId: string): void {
    if (this.busyTask()) return;
    this.busyTask.set(workItemId);
    this.api.clearTeam(workItemId, newRequestId()).subscribe({
      next: () => {
        this.busyTask.set(null);
        this.toast.success(this.t('Returned to its pool.', 'أعيدت إلى مجموعتها.'));
        this.load(this.instanceId());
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
    this.load(this.instanceId());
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
        this.load(this.instanceId());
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

  private load(id: string): void {
    forkJoin({
      overview: this.api.activityOverview(id),
      current: this.api.currentTaskType(id),
    }).subscribe({
      next: ({ overview, current }) => {
        if (id !== this.instanceId()) return;
        this.error.set('');
        this.overview.set(overview);
        this.current.set(current);
        this.afterLoad();
      },
      error: (e) => {
        if (id !== this.instanceId()) return;
        this.error.set(
          apiErrorMessage(
            e,
            this.t(
              'This request could not be loaded, or it is outside your coverage.',
              'تعذر تحميل هذا الطلب، أو أنه خارج نطاقك.',
            ),
          ),
        );
      },
    });
  }

  /** Reopens the popup on a step's next form, or opens the form the grid asked for. */
  private afterLoad(): void {
    const follow = this.followVisit;
    this.followVisit = null;
    if (follow) {
      this.withTask(follow.workItemId, (found) => {
        const open = found && isOpenTask(found) ? found : null;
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
      this.withTask(wanted.workItemId, (found) => {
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
   * The named task with its step: from the sole current Task Type or the request's own steps when loaded there,
   * otherwise (parallel Task Types, an earlier visit) by its own read, which never fills the Task Type panel.
   */
  private withTask(workItemId: string, then: (found: StepTask | null) => void): void {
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
        if (id !== this.instanceId()) return;
        const item = step.tasks.find((t) => t.task.id === workItemId);
        then(item ? { item, step } : null);
      },
      error: (e) => {
        if (id !== this.instanceId()) return;
        this.toast.error(
          apiErrorMessage(e, this.t('This task could not be loaded.', 'تعذر تحميل هذه المهمة.')),
        );
      },
    });
  }

  /** The grid's Fill form / Preview form on exactly that task: its active form, else its last submitted one. */
  private openRequested(target: StepTask, mode: 'fill' | 'preview'): void {
    const task = target.item.task;
    if (isOpenTask(target) && task.selectedForm) {
      if (mode === 'fill' && target.item.canAct) this.openFill(target);
      else this.openPreviewActive(target);
      return;
    }
    const submitted = this.submittedFormsOf(task).slice(-1)[0];
    if (submitted) this.openPreview(task, target.step.name, submitted);
  }
}

function isOpenTask(target: StepTask): boolean {
  return target.item.task.status === 'Pending' || target.item.task.status === 'Claimed';
}
