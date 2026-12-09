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
import { PrimeTemplate } from 'primeng/api';
import { ButtonModule } from 'primeng/button';
import { Checkbox } from 'primeng/checkbox';
import { InputText } from 'primeng/inputtext';
import { MessageModule } from 'primeng/message';
import { ProgressSpinner } from 'primeng/progressspinner';
import { Select } from 'primeng/select';
import { Tab, TabList, TabPanel, TabPanels, Tabs } from 'primeng/tabs';
import { Tag } from 'primeng/tag';
import { Textarea } from 'primeng/textarea';
import { Timeline } from 'primeng/timeline';
import { forkJoin } from 'rxjs';
import { GeoMapComponent } from '@nwfm/shared/components/geo-map/geo-map.component';
import type { GeoPoint } from '@nwfm/shared/components/geo-map/google-maps.types';
import { OperationsApiService, apiErrorMessage } from '@ops/core/api/operations-api.service';
import {
  BusinessStatus,
  FormVisit,
  InstanceDetail,
  OperationsMainData,
  OperationsTaskAudience,
  TaskField,
  TaskOutcome,
  WorkItem,
  WorkspaceActivity,
  WorkspaceExecution,
  WorkspaceTask,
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
import {
  StepFormDialogComponent,
  StepFormResult,
  StepFormView,
} from './step-form-dialog.component';
import { resolveStepMapping } from './step-mapping';
import { TaskTypesComponent } from './task-types.component';
import { taskTypeVisits } from './task-types';
import {
  TagSeverity,
  answerText,
  businessStatusName,
  newRequestId,
  orderedExecutions,
  schemaFields,
  statusSeverity,
  statusView,
  submitOutcome,
  TIMELINE_TONE_CLASS,
  TimelineEntry,
  timelineEntries,
} from './task-display';

/** A task with the step and execution it belongs to. */
interface StepTask {
  item: WorkspaceTask;
  activity: WorkspaceActivity;
  execution: WorkspaceExecution;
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
 * A request's details, laid out like the management app's task details: an identity banner, fact
 * cards, the open steps with their actions, the completed steps with what was submitted, and tabs
 * for the timeline, the live graph and every step.
 */
@Component({
  selector: 'ops-instance-detail',
  standalone: true,
  imports: [
    DatePipe,
    FormsModule,
    PrimeTemplate,
    ButtonModule,
    Checkbox,
    InputText,
    MessageModule,
    ProgressSpinner,
    Select,
    Tabs,
    TabList,
    Tab,
    TabPanels,
    TabPanel,
    Tag,
    Textarea,
    Timeline,
    GeoMapComponent,
    LiveGraphComponent,
    StepFormDialogComponent,
    EditInstanceDialogComponent,
    CancelInstanceDialogComponent,
    AssignTeamDialogComponent,
    TaskTypesComponent,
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
  `,
})
export class InstanceDetailComponent {
  protected readonly locale = inject(LocaleService);
  private readonly api = inject(OperationsApiService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  private readonly store = inject(AuthStore);

  readonly instanceId = input.required<string>();
  /** The reference the grid showed, when known, until the main data arrives. */
  readonly reference = input<string | null>(null);
  /** Inside the tasks dialog: offers the full-page view. */
  readonly embedded = input(false);
  /** Open the current step's form as soon as the request loads (from the grid's row menu). */
  readonly openForm = input<'fill' | 'preview' | null>(null);
  /** Something was recorded: an outcome, a comment, a team, an edit or a cancellation. */
  readonly changed = output<void>();

  protected readonly detail = signal<InstanceDetail | null>(null);
  protected readonly mainData = signal<OperationsMainData | null>(null);
  protected readonly audiences = signal<OperationsTaskAudience[]>([]);
  protected readonly error = signal('');
  protected readonly graphExecutionId = signal<string | null>(null);
  protected readonly busyTask = signal<string | null>(null);
  protected allHistory = false;
  private readonly drafts = new Map<string, TaskDraft>();
  private pendingOpen: 'fill' | 'preview' | null = null;
  /** After a submit that opened the step's next form, reopen the popup on it. */
  private followVisit: { workItemId: string; previousVisit: string | null } | null = null;

  protected readonly formVisible = signal(false);
  protected readonly formView = signal<StepFormView | null>(null);
  protected readonly editVisible = signal(false);
  protected readonly cancelVisible = signal(false);
  protected readonly assignVisible = signal(false);
  protected readonly assignTarget = signal<{ id: string; name: string } | null>(null);

  protected readonly canAssign = computed(() => mayDo(this.store, PERMISSIONS.assignTasks));

  protected readonly executions = computed(() => orderedExecutions(this.detail()?.tree ?? []));

  /** The Task Types of the request, as the instance response describes them. */
  protected readonly taskTypes = computed(() => taskTypeVisits(this.executions()));
  /** The field activity (root request) the Task Types belong to; their live More Info is read through it. */
  protected readonly rootInstanceId = computed(() => {
    const root = this.detail()?.tree?.[0];
    return root && !root.parentInstanceId ? root.id : null;
  });

  private readonly allTasks = computed<StepTask[]>(() =>
    this.executions().flatMap(({ execution }) =>
      execution.activities.flatMap((activity) =>
        activity.tasks.map((item) => ({ item, activity, execution })),
      ),
    ),
  );

  protected readonly openTasks = computed(() =>
    this.allTasks().filter(
      (t) => t.item.task.status === 'Pending' || t.item.task.status === 'Claimed',
    ),
  );

  protected readonly completedSteps = computed(() =>
    this.allTasks()
      .filter((t) => t.item.task.status === 'Completed')
      .sort((a, b) => (a.item.task.completedAt ?? '').localeCompare(b.item.task.completedAt ?? '')),
  );

  protected readonly currentSteps = computed(() => {
    const fromTasks = this.openTasks().map((o) => o.activity.name);
    const names = fromTasks.length
      ? fromTasks
      : this.executions().flatMap(({ execution }) =>
          execution.activities.filter((a) => a.status === 'Active').map((a) => a.name),
        );
    return [...new Set(names)].join(', ');
  });

  protected readonly currentHolders = computed(() =>
    [
      ...new Set(
        this.audiences()
          .map((a) => a.claimedByName || a.assignedTeamName || a.assignedGroup)
          .filter((n): n is string => !!n),
      ),
    ].join(', '),
  );

  protected readonly started = computed(
    () => this.detail()?.history.find((h) => h.type === 'InstanceStarted') ?? null,
  );

  protected readonly finished = computed(
    () =>
      this.detail()?.history.find(
        (h) =>
          h.type === 'InstanceCompleted' ||
          h.type === 'InstanceCancelled' ||
          h.type === 'InstanceFailed',
      ) ?? null,
  );

  protected readonly referenceText = computed(
    () =>
      this.mainData()?.reference ||
      this.reference() ||
      '#' + (this.detail()?.id ?? this.instanceId()).slice(0, 8),
  );

  protected readonly point = computed<GeoPoint | null>(() => {
    const main = this.mainData();
    return main?.latitude != null && main.longitude != null
      ? { lat: main.latitude, lng: main.longitude, address: main.address }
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

  protected readonly executionOptions = computed(() =>
    this.executions().map((entry) => ({
      label:
        '— '.repeat(entry.depth) +
        entry.execution.name +
        ' (' +
        this.label(entry.execution.status) +
        ')',
      value: entry.execution.id,
    })),
  );

  constructor() {
    effect(() => {
      const id = this.instanceId();
      untracked(() => {
        this.detail.set(null);
        this.mainData.set(null);
        this.graphExecutionId.set(null);
        this.drafts.clear();
        this.pendingOpen = this.openForm();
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

  /** Who completed a step: the actor of the completion recorded closest to it. */
  protected completedBy(task: WorkItem, activity: WorkspaceActivity): string | null {
    if (!task.completedAt) return null;
    const at = Date.parse(task.completedAt);
    const match = (this.detail()?.history ?? [])
      .filter((e) => e.type === 'WorkItemCompleted' && e.nodeKey === activity.nodeKey)
      .sort(
        (a, b) => Math.abs(Date.parse(a.occurredAt) - at) - Math.abs(Date.parse(b.occurredAt) - at),
      )[0];
    return match?.actorName ?? null;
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

  /** The timeline, newest first; the key view folds the engine events one action writes into one line. */
  protected history(): TimelineEntry[] {
    const detail = this.detail();
    if (!detail) return [];
    return timelineEntries(
      detail.history,
      detail.id,
      this.executions().map((e) => e.execution),
      this.locale.locale(),
      this.allHistory,
    );
  }

  protected markerClass(entry: TimelineEntry): string {
    return TIMELINE_TONE_CLASS[entry.tone];
  }

  protected stepName(nodeKey: string): string {
    for (const { execution } of this.executions()) {
      const activity = execution.activities.find((a) => a.nodeKey === nodeKey);
      if (activity) return activity.name;
    }
    return nodeKey;
  }

  protected audienceFor(workItemId: string): OperationsTaskAudience | undefined {
    return this.audiences().find((a) => a.workItemId === workItemId);
  }

  protected sourceLabel(source: string): string {
    const labels: Record<string, [string, string]> = {
      Group: ['group', 'مجموعة'],
      Role: ['role', 'دور'],
      User: ['user', 'مستخدم'],
      Department: ['department', 'إدارة'],
      Team: ['team', 'فريق'],
    };
    const known = labels[source];
    return known ? this.t(known[0], known[1]) : source;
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

  protected lastSubmittedForm(
    activity: WorkspaceActivity,
  ): { task: WorkItem; form: SubmittedForm } | null {
    for (const item of [...activity.tasks].reverse()) {
      const forms = this.submittedFormsOf(item.task);
      if (forms.length) return { task: item.task, form: forms[forms.length - 1]! };
    }
    return null;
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
      stepName: open.activity.name,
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
      stepName: open.activity.name,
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
    this.assignTarget.set({ id: open.item.task.id, name: open.activity.name });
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
      detail: this.api.instance(id),
      audiences: this.api.assignees(id),
      main: this.api.mainData(id),
    }).subscribe({
      next: ({ detail, audiences, main }) => {
        if (id !== this.instanceId()) return;
        this.error.set('');
        this.detail.set(detail);
        this.audiences.set(audiences);
        this.mainData.set(main);
        if (!this.graphExecutionId())
          this.graphExecutionId.set(this.currentExecutionId(detail) ?? detail.id);
        this.afterLoad();
      },
      error: (e) => {
        if (id !== this.instanceId()) return;
        this.error.set(
          apiErrorMessage(
            e,
            this.t(
              'This instance could not be loaded, or it is outside your coverage.',
              'تعذر تحميل هذه النسخة، أو أنها خارج نطاقك.',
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
      const open = this.openTasks().find((o) => o.item.task.id === follow.workItemId);
      const visit = open?.item.task.selectedForm?.visitId ?? null;
      if (open && open.item.canAct && visit && visit !== follow.previousVisit) {
        this.toast.success(
          this.t('The next form of this step is ready.', 'النموذج التالي لهذه الخطوة جاهز.'),
        );
        this.openFill(open);
      }
      return;
    }
    const wanted = this.pendingOpen;
    this.pendingOpen = null;
    if (!wanted) return;
    const withForm = this.openTasks().filter((o) => o.item.task.selectedForm);
    const target = withForm.find((o) => o.item.canAct) ?? withForm[0];
    if (!target) return;
    if (wanted === 'fill' && target.item.canAct) this.openFill(target);
    else this.openPreviewActive(target);
  }

  /** The deepest execution with an open task, so the graph opens where the work is. */
  private currentExecutionId(detail: InstanceDetail): string | null {
    const ordered = orderedExecutions(detail.tree);
    const withWork = ordered.filter(({ execution }) =>
      execution.activities.some((a) =>
        a.tasks.some((t) => t.task.status === 'Pending' || t.task.status === 'Claimed'),
      ),
    );
    return withWork.sort((a, b) => b.depth - a.depth)[0]?.execution.id ?? null;
  }
}
