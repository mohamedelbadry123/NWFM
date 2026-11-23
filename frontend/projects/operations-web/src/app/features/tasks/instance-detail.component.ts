import { DatePipe } from '@angular/common';
import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { forkJoin } from 'rxjs';
import { OperationsApiService, apiErrorMessage } from '@ops/core/api/operations-api.service';
import {
  InstanceDetail,
  OperationsTaskAudience,
  TaskField,
  TaskOutcome,
  WorkItem,
  WorkspaceActivity,
  WorkspaceExecution,
  WorkspaceTask,
} from '@ops/core/api/operations.models';
import { LocaleService } from '@ops/core/i18n/locale.service';
import { ToastService } from '@ops/core/notifications/toast.service';
import { LiveGraphComponent } from './live-graph.component';
import {
  TONE_CLASSES,
  historyDetail,
  historyLabel,
  isKeyHistoryEvent,
  formSchemaFields,
  newRequestId,
  orderedExecutions,
  statusView,
} from './task-display';

/** An open task with the step and execution it belongs to. */
interface OpenTask {
  item: WorkspaceTask;
  activity: WorkspaceActivity;
  execution: WorkspaceExecution;
}

/** What the operator is entering for one task. The request ID is kept until the action succeeds. */
interface TaskDraft {
  requestId: string;
  comment: string;
  values: Record<string, unknown>;
}

@Component({
  selector: 'ops-instance-detail',
  standalone: true,
  imports: [DatePipe, FormsModule, RouterLink, LiveGraphComponent],
  template: `
    <div class="space-y-5">
      <a routerLink="/tasks" class="text-sm font-semibold text-primary-600 hover:underline"
        >← {{ t('Back to tasks', 'العودة إلى المهام') }}</a
      >

      @if (error()) {
        <p role="alert" class="ops-card p-4 text-sm text-red-600">{{ error() }}</p>
      } @else if (!detail()) {
        <p class="text-sm text-slate-500">{{ t('Loading…', 'جارٍ التحميل…') }}</p>
      } @else {
        @let root = executions()[0]!.execution;
        <section class="ops-card p-5">
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h1 class="text-2xl font-bold">{{ root.name }}</h1>
              <p class="mt-1 text-sm text-slate-500 dark:text-slate-400">
                #{{ detail()!.id.slice(0, 8) }}
                @if (started(); as s) {
                  · {{ t('Started', 'بدأت') }} {{ s.occurredAt | date: 'medium' }}
                  @if (s.actorName) {
                    {{ t('by', 'بواسطة') }} {{ s.actorName }}
                  }
                }
              </p>
            </div>
            <span class="ops-chip text-sm" [class]="tone(root.status)">{{
              label(root.status)
            }}</span>
          </div>
          <dl class="mt-5 grid gap-4 sm:grid-cols-3">
            <div>
              <dt class="ops-label">{{ t('Current step', 'الخطوة الحالية') }}</dt>
              <dd class="font-semibold">{{ currentSteps() || '—' }}</dd>
            </div>
            <div>
              <dt class="ops-label">{{ t('Assigned to', 'مسندة إلى') }}</dt>
              <dd class="font-semibold">{{ currentHolders() || '—' }}</dd>
            </div>
            <div>
              <dt class="ops-label">{{ t('Location', 'الموقع') }}</dt>
              <dd class="font-semibold">{{ locationLabel() || '—' }}</dd>
            </div>
          </dl>
        </section>

        <section class="ops-card p-5">
          <div class="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 class="font-semibold">{{ t('Workflow progress', 'تقدم سير العمل') }}</h2>
            @if (executions().length > 1) {
              <select
                class="ops-input w-auto"
                [ngModel]="graphExecutionId()"
                (ngModelChange)="graphExecutionId.set($event)"
                [attr.aria-label]="t('Execution', 'التنفيذ')"
              >
                @for (entry of executions(); track entry.execution.id) {
                  <option [ngValue]="entry.execution.id">
                    {{ '— '.repeat(entry.depth) }}{{ entry.execution.name }} ({{
                      label(entry.execution.status)
                    }})
                  </option>
                }
              </select>
            }
          </div>
          <ops-live-graph [instanceId]="graphExecutionId() ?? detail()!.id" />
        </section>

        <section class="space-y-3">
          <h2 class="text-lg font-semibold">{{ t('Open tasks', 'المهام المفتوحة') }}</h2>
          @if (openTasks().length === 0) {
            <p class="ops-card p-5 text-sm text-slate-500">
              {{
                t('No task is waiting for a person right now.', 'لا توجد مهمة بانتظار شخص حالياً.')
              }}
            </p>
          }
          @for (open of openTasks(); track open.item.task.id) {
            @let task = open.item.task;
            @let audience = audienceFor(task.id);
            <article class="ops-card p-5">
              <div class="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 class="font-semibold">{{ open.activity.name }}</h3>
                  @if (open.execution.id !== detail()!.id) {
                    <p class="text-xs text-slate-500">
                      {{ t('In', 'ضمن') }} {{ open.execution.name }}
                    </p>
                  }
                </div>
                <span class="ops-chip" [class]="tone(task.status)">{{ label(task.status) }}</span>
              </div>

              <dl class="mt-4 grid gap-4 text-sm sm:grid-cols-3">
                <div>
                  <dt class="ops-label">{{ t('Assigned group', 'المجموعة المسندة') }}</dt>
                  <dd>
                    {{
                      audience?.assignedGroup ||
                        task.assignmentGroupName ||
                        open.activity.assignedGroup ||
                        '—'
                    }}
                  </dd>
                </div>
                <div>
                  <dt class="ops-label">{{ t('Held by', 'لدى') }}</dt>
                  <dd>
                    {{
                      audience?.claimedByName ||
                        (task.claimedByUserId
                          ? t('Another user', 'مستخدم آخر')
                          : t('Nobody yet', 'لا أحد بعد'))
                    }}
                  </dd>
                </div>
                <div>
                  <dt class="ops-label">{{ t('Due', 'الاستحقاق') }}</dt>
                  <dd
                    [class.text-red-600]="isOverdue(task.dueAt)"
                    [class.font-semibold]="isOverdue(task.dueAt)"
                  >
                    {{ task.dueAt ? (task.dueAt | date: 'medium') : '—' }}
                  </dd>
                </div>
              </dl>

              <div class="mt-4">
                <p class="ops-label">{{ t('Who can act', 'من يمكنه التنفيذ') }}</p>
                @if (audience?.candidates?.length) {
                  <ul class="flex flex-wrap gap-2">
                    @for (person of audience!.candidates; track person.name + person.source) {
                      <li
                        class="ops-chip bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200"
                      >
                        {{ person.name }}
                        <span class="opacity-60">· {{ sourceLabel(person.source) }}</span>
                      </li>
                    }
                  </ul>
                } @else {
                  <p class="text-sm text-slate-500">
                    {{
                      t(
                        'No eligible people are listed for this task.',
                        'لا يوجد أشخاص مؤهلون مدرجون لهذه المهمة.'
                      )
                    }}
                  </p>
                }
              </div>

              @if (instructions(task); as text) {
                <p
                  class="mt-4 rounded-lg bg-primary-50 px-3 py-2 text-sm text-primary-900 dark:bg-primary-900/30 dark:text-primary-100"
                >
                  {{ text }}
                </p>
              }

              @if (open.item.canAct) {
                @let draft = draftFor(task.id);
                @let fields = fieldsFor(task);
                <div class="mt-5 space-y-4 border-t border-slate-200 pt-4 dark:border-slate-800">
                  @if (fields === null) {
                    <p
                      class="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-900/30 dark:text-amber-100"
                    >
                      {{
                        t(
                          'This step is completed through its form, which the operations application does not open yet. Complete it in the management application.',
                          'تُنجز هذه الخطوة عبر نموذجها، ولا يفتحه تطبيق العمليات بعد. أنجزها من تطبيق الإدارة.'
                        )
                      }}
                    </p>
                  } @else {
                    @if (fields.length) {
                      <div class="grid gap-3 sm:grid-cols-2">
                        @for (field of fields; track field.key) {
                          <label class="block" [class.sm:col-span-2]="field.type === 'textarea'">
                            <span class="ops-label"
                              >{{ locale.name(field.labelEn, field.labelAr) }}
                              @if (field.required) {
                                <span class="text-red-600">*</span>
                              }
                            </span>
                            @switch (field.type) {
                              @case ('textarea') {
                                <textarea
                                  class="ops-input"
                                  rows="3"
                                  [ngModel]="draft.values[field.key]"
                                  (ngModelChange)="draft.values[field.key] = $event"
                                ></textarea>
                              }
                              @case ('select') {
                                <select
                                  class="ops-input"
                                  [ngModel]="draft.values[field.key]"
                                  (ngModelChange)="draft.values[field.key] = $event"
                                >
                                  <option [ngValue]="undefined">—</option>
                                  @if (field.choices) {
                                    @for (choice of field.choices; track choice.value) {
                                      <option [ngValue]="choice.value">
                                        {{ locale.name(choice.labelEn, choice.labelAr) }}
                                      </option>
                                    }
                                  } @else {
                                    @for (option of field.options ?? []; track option) {
                                      <option [ngValue]="option">{{ option }}</option>
                                    }
                                  }
                                </select>
                              }
                              @case ('yesno') {
                                <select
                                  class="ops-input"
                                  [ngModel]="draft.values[field.key]"
                                  (ngModelChange)="draft.values[field.key] = $event"
                                >
                                  <option [ngValue]="undefined">—</option>
                                  <option [ngValue]="true">{{ t('Yes', 'نعم') }}</option>
                                  <option [ngValue]="false">{{ t('No', 'لا') }}</option>
                                </select>
                              }
                              @case ('checkbox') {
                                <input
                                  type="checkbox"
                                  class="h-4 w-4 accent-primary-600"
                                  [ngModel]="draft.values[field.key] === true"
                                  (ngModelChange)="draft.values[field.key] = $event"
                                />
                              }
                              @case ('boolean') {
                                <input
                                  type="checkbox"
                                  class="h-4 w-4 accent-primary-600"
                                  [ngModel]="draft.values[field.key] === true"
                                  (ngModelChange)="draft.values[field.key] = $event"
                                />
                              }
                              @default {
                                <input
                                  class="ops-input"
                                  [type]="inputType(field)"
                                  [ngModel]="draft.values[field.key]"
                                  (ngModelChange)="
                                    draft.values[field.key] =
                                      field.type === 'number' ? toNumber($event) : $event
                                  "
                                />
                              }
                            }
                          </label>
                        }
                      </div>
                    }
                  }

                  <label class="block">
                    <span class="ops-label">{{ t('Comment', 'تعليق') }}</span>
                    <textarea
                      class="ops-input"
                      rows="2"
                      maxlength="4000"
                      [(ngModel)]="draft.comment"
                      [placeholder]="
                        t(
                          'Required when rejecting or when the outcome asks for it',
                          'مطلوب عند الرفض أو عندما تتطلبه النتيجة'
                        )
                      "
                    ></textarea>
                  </label>

                  @if (open.item.completionBlocked) {
                    <p class="text-sm text-amber-700 dark:text-amber-300">
                      {{
                        t(
                          'Required integrations of this step are still running; completion may be refused until they finish.',
                          'لا تزال تكاملات مطلوبة لهذه الخطوة قيد التنفيذ؛ قد يُرفض الإنجاز حتى تنتهي.'
                        )
                      }}
                    </p>
                  }

                  <div class="flex flex-wrap gap-2">
                    @for (outcome of outcomes(task.availableOutcomes); track outcome.outcomeKey) {
                      <button
                        type="button"
                        [class]="outcomeClass(outcome)"
                        [disabled]="busyTask() === task.id || fields === null"
                        (click)="act(task, outcome, fields)"
                      >
                        {{ locale.name(outcome.name, outcome.nameAr) }}
                      </button>
                    }
                    <button
                      type="button"
                      class="ops-btn ops-btn-ghost"
                      [disabled]="busyTask() === task.id || !draft.comment.trim()"
                      (click)="comment(task.id)"
                    >
                      {{ t('Add comment only', 'إضافة تعليق فقط') }}
                    </button>
                  </div>
                </div>
              } @else if (open.item.disabledReason) {
                <p class="mt-4 text-sm text-slate-500">{{ open.item.disabledReason }}</p>
              }
            </article>
          }
        </section>

        <section class="ops-card">
          <h2 class="border-b border-slate-200 px-5 py-4 font-semibold dark:border-slate-800">
            {{ t('Steps', 'الخطوات') }}
          </h2>
          <div class="overflow-x-auto">
            <table class="w-full min-w-[44rem] text-sm">
              <thead
                class="bg-slate-50 text-xs uppercase tracking-wide text-slate-500 dark:bg-slate-800/50 dark:text-slate-400"
              >
                <tr>
                  <th class="px-4 py-3 text-start">{{ t('Step', 'الخطوة') }}</th>
                  <th class="px-4 py-3 text-start">{{ t('Status', 'الحالة') }}</th>
                  <th class="px-4 py-3 text-start">
                    {{ t('Assigned group', 'المجموعة المسندة') }}
                  </th>
                  <th class="px-4 py-3 text-start">{{ t('Started', 'البدء') }}</th>
                  <th class="px-4 py-3 text-start">{{ t('Finished', 'الانتهاء') }}</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-200 dark:divide-slate-800">
                @for (entry of executions(); track entry.execution.id) {
                  @for (activity of entry.execution.activities; track activity.id) {
                    <tr>
                      <td
                        class="px-4 py-3"
                        [style.padding-inline-start.rem]="1 + entry.depth * 1.25"
                      >
                        <span class="font-medium">{{ activity.name }}</span>
                        @if (entry.depth > 0) {
                          <span class="text-xs text-slate-500"> · {{ entry.execution.name }}</span>
                        }
                      </td>
                      <td class="px-4 py-3">
                        <span class="ops-chip" [class]="tone(activity.status)">{{
                          label(activity.status)
                        }}</span>
                      </td>
                      <td class="px-4 py-3">{{ activity.assignedGroup || '—' }}</td>
                      <td class="px-4 py-3">{{ activity.startedAt | date: 'short' }}</td>
                      <td class="px-4 py-3">
                        {{ activity.completedAt ? (activity.completedAt | date: 'short') : '—' }}
                      </td>
                    </tr>
                  }
                }
              </tbody>
            </table>
          </div>
        </section>

        <section class="ops-card p-5">
          <div class="mb-4 flex items-center justify-between gap-3">
            <h2 class="font-semibold">{{ t('History', 'السجل') }}</h2>
            <label class="flex items-center gap-2 text-sm">
              <input type="checkbox" class="h-4 w-4 accent-primary-600" [(ngModel)]="allHistory" />
              {{ t('Show system events', 'إظهار أحداث النظام') }}
            </label>
          </div>
          <ol class="space-y-3 border-s border-slate-200 ps-5 dark:border-slate-700">
            @for (event of history(); track event.id) {
              <li class="relative">
                <span
                  class="absolute -start-[1.6rem] top-1.5 h-2.5 w-2.5 rounded-full bg-primary-500"
                ></span>
                <p class="text-sm font-medium">
                  {{ historyLabel(event.type) }}
                  @if (event.nodeKey) {
                    <span class="text-slate-500">· {{ stepName(event.nodeKey) }}</span>
                  }
                </p>
                @if (historyDetail(event.payloadJson); as text) {
                  <p class="text-sm text-slate-600 dark:text-slate-300">{{ text }}</p>
                }
                <p class="text-xs text-slate-500">
                  {{ event.occurredAt | date: 'medium' }}
                  @if (event.actorName) {
                    · {{ event.actorName }}
                  }
                </p>
              </li>
            }
          </ol>
        </section>
      }
    </div>
  `,
})
export class InstanceDetailComponent {
  protected readonly locale = inject(LocaleService);
  private readonly api = inject(OperationsApiService);
  private readonly toast = inject(ToastService);

  /** Bound from the `instances/:instanceId` route. */
  readonly instanceId = input.required<string>();

  protected readonly detail = signal<InstanceDetail | null>(null);
  protected readonly audiences = signal<OperationsTaskAudience[]>([]);
  protected readonly error = signal('');
  protected readonly graphExecutionId = signal<string | null>(null);
  protected readonly busyTask = signal<string | null>(null);
  protected allHistory = false;
  private readonly drafts = new Map<string, TaskDraft>();
  private readonly formFieldCache = new Map<string, TaskField[] | null>();

  protected readonly executions = computed(() => orderedExecutions(this.detail()?.tree ?? []));

  protected readonly openTasks = computed<OpenTask[]>(() =>
    this.executions().flatMap(({ execution }) =>
      execution.activities.flatMap((activity) =>
        activity.tasks
          .filter((item) => item.task.status === 'Pending' || item.task.status === 'Claimed')
          .map((item) => ({ item, activity, execution })),
      ),
    ),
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
          .map((a) => a.claimedByName || a.assignedGroup)
          .filter((n): n is string => !!n),
      ),
    ].join(', '),
  );

  protected readonly locationLabel = computed(() =>
    (this.detail()?.location ?? [])
      .map((p) => this.locale.name(p.nameEn, p.nameAr) || p.code)
      .join(' / '),
  );

  protected readonly started = computed(
    () => this.detail()?.history.find((h) => h.type === 'InstanceStarted') ?? null,
  );

  constructor() {
    effect(() => {
      const id = this.instanceId();
      untracked(() => {
        this.detail.set(null);
        this.graphExecutionId.set(null);
        this.drafts.clear();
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

  protected tone(status: string): string {
    return TONE_CLASSES[statusView(status, this.locale.locale()).tone];
  }

  protected history() {
    const events = this.detail()?.history ?? [];
    const shown = this.allHistory ? events : events.filter((e) => isKeyHistoryEvent(e.type));
    return [...shown].reverse();
  }

  protected historyLabel(type: string): string {
    return historyLabel(type, this.locale.locale());
  }

  protected readonly historyDetail = historyDetail;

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

  protected outcomeClass(outcome: TaskOutcome): string {
    const negative = /reject|return|decline|cancel/i.test(outcome.outcomeKey);
    return `ops-btn ${negative ? 'ops-btn-danger' : 'ops-btn-primary'}`;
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

  protected draftFor(workItemId: string): TaskDraft {
    let draft = this.drafts.get(workItemId);
    if (!draft) {
      draft = { requestId: newRequestId(), comment: '', values: {} };
      this.drafts.set(workItemId, draft);
    }
    return draft;
  }

  /**
   * The fields to fill for a task: its step's Form Engine form when it has one, else the simple
   * fields configured on the activity. Null when the form needs the management application.
   */
  protected fieldsFor(task: WorkItem): TaskField[] | null {
    if (!task.selectedForm) return task.formFields ?? [];
    const key = task.id + ':' + (task.selectedForm.visitId ?? task.formVisitId ?? '');
    if (!this.formFieldCache.has(key))
      this.formFieldCache.set(key, formSchemaFields(task.selectedForm.schemaJson));
    return this.formFieldCache.get(key)!;
  }

  protected act(task: WorkItem, outcome: TaskOutcome, fields: TaskField[] | null): void {
    const workItemId = task.id;
    const draft = this.draftFor(workItemId);
    const needsComment = outcome.requiresComment || /reject/i.test(outcome.outcomeKey);
    if (needsComment && !draft.comment.trim()) {
      this.toast.error(this.t('Add a comment for this outcome.', 'أضف تعليقاً لهذه النتيجة.'));
      return;
    }
    const missing = (fields ?? []).filter(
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
        formVisitId: task.selectedForm ? (task.selectedForm.visitId ?? task.formVisitId) : null,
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
    forkJoin({ detail: this.api.instance(id), audiences: this.api.assignees(id) }).subscribe({
      next: ({ detail, audiences }) => {
        if (id !== this.instanceId()) return;
        this.error.set('');
        this.detail.set(detail);
        this.audiences.set(audiences);
        if (!this.graphExecutionId())
          this.graphExecutionId.set(this.currentExecutionId(detail) ?? detail.id);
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
