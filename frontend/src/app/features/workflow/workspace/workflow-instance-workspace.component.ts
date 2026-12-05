import { WorkflowMoreInfoSnapshotComponent } from '../more-info/workflow-more-info-snapshot.component';
import { WorkflowFormProgressComponent } from './workflow-form-progress.component';
import { WorkflowRoutingService, RoutingProgress } from '../designer/workflow-routing.service';
import { WorkflowSelectedFormComponent } from './workflow-selected-form.component';
import { WorkflowMappingInvocationsComponent } from '../mapping/workflow-mapping-invocations.component';
import { StepMappingMemory, preparingReason } from '../mapping/workflow-step-mapping';
import type { MappingInvocationDto } from '../mapping/mapping.models';
import {
  QueryList,
  ViewChildren,
  Component,
  DestroyRef,
  OnInit,
  inject,
  signal,
} from '@angular/core';
import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { interval } from 'rxjs';
import { LocaleService } from '@core/i18n/locale.service';
import { AuthStore } from '@core/auth/auth.store';
import { TranslateService } from '@ngx-translate/core';
import { LEVEL_LABEL_KEYS } from '@shared/components/org-scope/org-scope.model';
import { WorkflowIntegrationsService } from '../integrations/workflow-integrations.service';
import {
  WorkflowWorkspaceService,
  WorkspaceDetail,
  WorkspaceBusinessStatus,
  WorkspaceExecution,
  WorkspaceLocationPart,
  WorkspaceTask,
} from './workflow-workspace.service';

@Component({
  selector: 'app-workflow-instance-workspace',
  standalone: true,
  imports: [
    WorkflowFormProgressComponent,
    WorkflowMoreInfoSnapshotComponent,
    WorkflowSelectedFormComponent,
    WorkflowMappingInvocationsComponent,
    FormsModule,
    DatePipe,
    RouterLink,
    NgTemplateOutlet,
  ],
  template: ` <main class="p-5 sm:p-8 space-y-6 max-w-7xl mx-auto">
      <a routerLink="/admin/workflow/instances" class="text-primary underline">{{
        t('Back to instances', 'العودة إلى النسخ')
      }}</a>
      @if (error()) {
        <p class="p-4 rounded-xl border border-red-300 bg-red-50 text-red-800" role="alert">
          {{ error() }}
        </p>
      }
      @if (detail(); as model) {
        <header class="flex flex-wrap justify-between gap-4">
          <div>
            <h1 class="text-2xl font-semibold">{{ model.tree[0].name }}</h1>
            <p class="mt-2">
              {{ model.tree[0].status }}
              @if (model.location.length) {
                · {{ location(model.location) }}
              }
              <span class="block">
                {{ t('Activity status', 'حالة النشاط') }} ·
                {{ statusLabel(model.tree[0].businessStatus) }}
              </span>
            </p>
          </div>
          <button class="wf-btn-secondary" (click)="load()" [disabled]="loading()">
            {{ t('Refresh', 'تحديث') }}
          </button>
        </header>
        @if (model.isDemo) {
          <div class="rounded-xl bg-amber-50 border border-amber-300 text-amber-950 p-4 space-y-2">
            <strong>{{ t('Demo instance', 'نسخة تجريبية') }}</strong>
            @if (model.demoActors.length) {
              <label class="block"
                >{{ t('Test as user', 'التجربة كمستخدم')
                }}<select
                  class="wf-input max-w-md"
                  [(ngModel)]="demoActor"
                  (ngModelChange)="load()"
                >
                  <option value="">{{ t('Signed-in user', 'المستخدم الحالي') }}</option>
                  @for (actor of model.demoActors; track actor.userId) {
                    <option [value]="actor.userId">{{ actor.name }}</option>
                  }
                </select></label
              >
              <p class="text-sm">
                {{
                  t(
                    'Every action records your account and the selected demo user.',
                    'يتم تسجيل حسابك والمستخدم التجريبي المحدد مع كل إجراء.'
                  )
                }}
              </p>
            }
          </div>
        }
        <section class="space-y-4" [attr.aria-label]="t('Workflow progress', 'تقدم سير العمل')">
          <ng-container *ngTemplateOutlet="execution; context: { $implicit: model.tree[0] }" />
        </section>
        @if (coordination().length) {
          <section
            class="rounded-xl border bg-white dark:bg-dark-800 p-5 space-y-3"
            aria-live="polite"
          >
            <h2 class="text-lg font-semibold">
              {{ t('Routing and coordination', 'المسارات والتنسيق') }}
            </h2>
            @for (gate of coordination(); track gate.activationId) {
              <article class="border rounded-lg p-3">
                <strong>{{ gate.name }} · {{ gate.waitFor }} · {{ gate.status }}</strong>
                <p class="mt-2">{{ gate.explanation }}</p>
                <ul class="mt-2">
                  @for (branch of gate.branches; track branch.tokenId) {
                    <li>{{ branch.name }} — {{ branch.status }}</li>
                  }
                </ul>
                @if (gate.skipped.length) {
                  <p>{{ t('Not activated', 'لم يتم تفعيلها') }}: {{ gate.skipped.length }}</p>
                }
                @if (gate.deadlineAt) {
                  <p>{{ t('Deadline', 'المهلة') }}: {{ gate.deadlineAt | date: 'medium' }}</p>
                }
              </article>
            }
          </section>
        }
        <details class="rounded-xl border bg-white dark:bg-dark-800 p-5" open>
          <summary class="text-lg font-medium cursor-pointer">
            {{ t('Events and integrations', 'الأحداث والتكاملات') }}
          </summary>
          <div class="space-y-3 mt-4">
            @for (operation of model.operations; track operation.id) {
              <article class="border rounded-lg p-3">
                <div class="flex flex-wrap items-center justify-between gap-3">
                  <strong>{{ operation.name || operation.kind }}</strong
                  ><span
                    >{{ operation.status }} · {{ operation.attempts }}
                    {{ t('attempts', 'محاولات') }}</span
                  >
                </div>
                <p class="text-sm mt-1">
                  {{ operation.trigger }} ·
                  {{
                    operation.required
                      ? t('Required before advancing', 'مطلوب قبل الانتقال')
                      : t('Background delivery', 'إرسال في الخلفية')
                  }}
                </p>
                @if (operation.eventNodeKey) {
                  <p class="text-xs opacity-70">
                    {{ t('Event node', 'عقدة الحدث') }}: {{ operation.eventNodeKey }} ·
                    {{ t('Source', 'المصدر') }}: {{ sourceName(operation.activityId) }}
                  </p>
                }
                @if (operation.error) {
                  <p class="text-red-600 mt-2">{{ operation.error }}</p>
                }
                @if (operation.status === 'Failed' && canManage()) {
                  <button
                    class="wf-btn-secondary mt-2"
                    [disabled]="busy()"
                    (click)="retry(operation.id)"
                  >
                    {{ t('Retry delivery', 'إعادة محاولة الإرسال') }}
                  </button>
                }
                @if (operation.responseJson) {
                  <details class="mt-2">
                    <summary>{{ t('Response details', 'تفاصيل الاستجابة') }}</summary>
                    <pre class="text-xs overflow-auto max-h-56 p-3">{{
                      operation.responseJson
                    }}</pre>
                  </details>
                }
              </article>
            } @empty {
              <p class="text-sm opacity-70">
                {{ t('No integration events yet.', 'لا توجد أحداث تكامل حتى الآن.') }}
              </p>
            }
          </div>
        </details>
        <app-workflow-mapping-invocations
          [rootInstanceId]="model.id"
          [refreshToken]="model"
          [canManage]="canManage()"
          (loaded)="invocations.set($event)"
        />
        <details class="rounded-xl border bg-white dark:bg-dark-800 p-5" open>
          <summary class="text-lg font-medium cursor-pointer">
            {{ t('History and comments', 'السجل والتعليقات') }}
          </summary>
          <ol class="mt-4 space-y-3">
            @for (event of model.history; track event.id) {
              <li class="border-s-2 ps-4">
                <div class="text-sm">
                  <strong>{{ event.type }}</strong> ·
                  {{ event.actorName || t('System', 'النظام') }} ·
                  {{ event.occurredAt | date: 'medium' }}
                </div>
                @if (statusHistory(event); as detail) {
                  <p class="text-sm">
                    {{ detail.level }} · {{ detail.previous || t('Not configured', 'غير محددة') }} →
                    {{ detail.current || t('Not configured', 'غير محددة') }}
                  </p>
                  <small
                    >{{ detail.rule }} · {{ detail.transitionKey || event.nodeKey }} ·
                    {{ t('Version', 'الإصدار') }} {{ detail.versionId }}</small
                  >
                }
                @if (comment(event.payloadJson)) {
                  <p class="whitespace-pre-wrap mt-1">{{ comment(event.payloadJson) }}</p>
                }
                <span class="text-xs opacity-60">{{ event.nodeKey }}</span>
              </li>
            }
          </ol>
        </details>
      } @else if (loading()) {
        <p>{{ t('Loading instance…', 'جارٍ تحميل النسخة…') }}</p>
      }
    </main>
    <ng-template #execution let-run>
      <div class="space-y-3">
        @for (activity of run.activities; track activity.id) {
          <article
            class="rounded-xl border p-4 bg-white dark:bg-dark-800"
            [class.border-primary]="activity.status === 'Active'"
          >
            <div class="flex flex-wrap justify-between gap-3">
              <h2 class="font-semibold">{{ activity.name }}</h2>
              <span>{{ phase(activity.phase) || activity.status }}</span>
            </div>
            @if (activity.type === 'MainActivity' || activity.type === 'UserTask') {
              <p>
                {{
                  activity.type === 'MainActivity'
                    ? t('Task Type status', 'حالة نوع المهمة')
                    : t('Step status', 'حالة الخطوة')
                }}
                · {{ statusLabel(activity.businessStatus) }}
              </p>
            }
            <p class="text-xs opacity-70 mt-2">
              {{ activity.departmentCode }}
              @if (activity.fieldActivityCode) {
                · {{ activity.fieldActivityCode }}
              }
              @if (activity.dueAt) {
                · {{ t('Due', 'الاستحقاق') }} {{ activity.dueAt | date: 'medium' }}
                @if (overdue(activity.dueAt, activity.status)) {
                  <strong class="text-red-600">{{ t('Overdue', 'متأخر') }}</strong>
                }
              }
            </p>
            <p class="text-sm">
              {{ activity.sla?.name }}
              @if (activity.sla) {
                · {{ activity.sla.duration }} {{ activity.sla.durationUnit }} ·
                {{ activity.sla.timeZone }}
              }
            </p>
            @if (activity.assignedGroup && !activity.tasks.length) {
              <p class="text-sm mt-2">
                {{ t('Assigned to', 'الإسناد إلى') }}: {{ activity.assignedGroup }}
              </p>
            }
            @if (activity.phase === 'WaitingForChild') {
              <p class="text-sm mt-2">
                {{
                  t(
                    'Complete the child workflow before approving this activity.',
                    'أكمل سير العمل الفرعي قبل اعتماد هذا النشاط.'
                  )
                }}
              </p>
            }
            @if (activity.phase === 'ChildFailed') {
              <p class="text-red-600 mt-2">
                {{
                  t(
                    'The child workflow failed or was cancelled. Parent approval is blocked.',
                    'فشل سير العمل الفرعي أو تم إلغاؤه. الاعتماد الرئيسي متوقف.'
                  )
                }}
              </p>
            }
            @if (!demoActor && activity.type === 'MainActivity' && activity.status !== 'Pending') {
              <button
                type="button"
                class="wf-btn-secondary mt-3"
                [attr.aria-expanded]="moreInfoTask() === activity.id"
                (click)="moreInfoTask.set(moreInfoTask() === activity.id ? null : activity.id)"
              >
                {{ t('More Info', 'معلومات إضافية') }}
              </button>
              @if (moreInfoTask() === activity.id) {
                <app-workflow-more-info-snapshot
                  [instanceId]="run.id"
                  [taskTypeExecutionId]="activity.id"
                />
              }
            }
            @for (child of children(run.id, activity.id); track child.id) {
              <details class="mt-4 border-s-2 ps-4" open>
                <summary class="cursor-pointer font-medium">
                  {{ child.name }} · {{ child.status }}
                </summary>
                <div class="mt-3">
                  <ng-container *ngTemplateOutlet="execution; context: { $implicit: child }" />
                </div>
              </details>
            }
            @for (entry of activity.tasks; track entry.task.id) {
              <div class="mt-4 border-t pt-4 space-y-3">
                <p class="text-sm">
                  {{ t('Assigned to', 'الإسناد إلى') }}:
                  <strong>{{ entry.task.assignmentGroupName }}</strong>
                </p>
                <app-workflow-form-progress
                  [steps]="entry.task.formSteps || []"
                  [history]="entry.task.formHistory || []"
                  [activeStepId]="entry.task.activeFormStepId"
                  [workItemId]="entry.task.id"
                  [completed]="entry.task.status === 'Completed'"
                />
                @if (entry.task.selectedForm) {
                  <app-workflow-selected-form
                    [selectedForm]="entry.task.selectedForm"
                    [workItemId]="entry.task.id"
                    [answers]="formValues[entry.task.id]"
                    [mappingSnapshot]="entry.task.mappingSnapshot"
                    [draftKey]="entry.task.formDraftKey"
                    [serverAnswers]="entry.task.formValues"
                    [actorKey]="demoActor"
                    (answersChange)="formValues[entry.task.id] = $event"
                    [readonly]="!entry.canAct"
                  />
                }
                @if (entry.canAct) {
                  @if (!demoActor) {
                    <a
                      class="text-primary underline text-sm"
                      [routerLink]="['/org/workflow/tasks', entry.task.id]"
                      >{{ t('Open task details', 'فتح تفاصيل المهمة') }}</a
                    >
                  }
                  <p class="text-sm">{{ entry.task.instructionsEn }}</p>
                  @for (field of entry.task.formFields || []; track field.key) {
                    <label class="block text-sm"
                      >{{ field.labelEn || field.key }}
                      @if (field.required) {
                        *
                      }
                      @if (field.type === 'select') {
                        <select
                          class="wf-input"
                          [(ngModel)]="formValues[entry.task.id][field.key]"
                          [required]="field.required"
                        >
                          <option value=""></option>
                          @for (option of field.options || []; track option) {
                            <option [value]="option">{{ option }}</option>
                          }
                        </select>
                      } @else if (field.type === 'boolean' || field.type === 'checkbox') {
                        <input type="checkbox" [(ngModel)]="formValues[entry.task.id][field.key]" />
                      } @else if (field.type === 'textarea') {
                        <textarea
                          class="wf-input"
                          rows="4"
                          [(ngModel)]="formValues[entry.task.id][field.key]"
                          [required]="field.required"
                        ></textarea>
                      } @else {
                        <input
                          class="wf-input"
                          [type]="
                            field.type === 'number'
                              ? 'number'
                              : field.type === 'date'
                                ? 'date'
                                : field.type === 'email'
                                  ? 'email'
                                  : 'text'
                          "
                          [(ngModel)]="formValues[entry.task.id][field.key]"
                          [required]="field.required"
                        />
                      }
                    </label>
                  }
                  <label class="block text-sm"
                    >{{ t('Comment', 'تعليق')
                    }}<textarea
                      class="wf-input"
                      rows="3"
                      maxlength="4000"
                      [(ngModel)]="comments[entry.task.id]"
                    ></textarea>
                  </label>
                  @if (entry.completionBlocked) {
                    <p role="status">
                      {{
                        t(
                          'Waiting for required events to finish. See Events and integrations for details.',
                          'بانتظار اكتمال الأحداث المطلوبة. راجع تفاصيل الأحداث والتكاملات.'
                        )
                      }}
                    </p>
                  }
                  <div class="flex flex-wrap gap-2">
                    @for (outcome of entry.task.availableOutcomes || []; track outcome.id) {
                      <button
                        class="wf-btn-primary"
                        [disabled]="busy() || entry.completionBlocked"
                        (click)="act(entry, outcome.outcomeKey)"
                      >
                        {{
                          outcome.outcomeKey === 'APPROVE'
                            ? entry.task.formSteps?.length
                              ? t('Submit and continue', 'إرسال ومتابعة')
                              : t('Accept', 'قبول')
                            : outcome.outcomeKey === 'REJECT'
                              ? t('Reject', 'رفض')
                              : outcome.name
                        }}
                      </button>
                    }
                    <button
                      class="wf-btn-secondary"
                      [disabled]="busy() || !comments[entry.task.id]?.trim()"
                      (click)="act(entry, 'comment')"
                    >
                      {{ t('Add comment', 'إضافة تعليق') }}
                    </button>
                  </div>
                } @else if (entry.task.status === 'Preparing') {
                  <p class="text-sm" role="status" data-testid="preparing-notice">
                    <strong>{{ t('Preparing', 'قيد التجهيز') }}:</strong>
                    {{ preparingNote(entry) }}
                  </p>
                } @else {
                  <p class="text-sm opacity-70">{{ entry.disabledReason }}</p>
                }
              </div>
            }
          </article>
        }
      </div>
    </ng-template>`,
})
export class WorkflowInstanceWorkspaceComponent implements OnInit {
  private readonly api = inject(WorkflowWorkspaceService);
  private readonly routingApi = inject(WorkflowRoutingService);
  readonly coordination = signal<RoutingProgress[]>([]);
  private readonly integrations = inject(WorkflowIntegrationsService);
  private readonly route = inject(ActivatedRoute);
  private readonly locale = inject(LocaleService);
  private readonly destroy = inject(DestroyRef);
  private readonly auth = inject(AuthStore);
  private readonly translate = inject(TranslateService);
  private readonly memory = inject(StepMappingMemory);
  readonly detail = signal<WorkspaceDetail | null>(null);
  /** Mapping receipts for this instance tree (loaded by the receipts panel; empty without access). */
  readonly invocations = signal<MappingInvocationDto[]>([]);
  readonly error = signal('');
  readonly loading = signal(false);
  readonly moreInfoTask = signal<string | null>(null);
  readonly busy = signal(false);
  demoActor = '';
  comments: Record<string, string> = {};
  formValues: Record<string, Record<string, unknown>> = {};
  private visits: Record<string, string | undefined> = {};
  /** Per task: the acting participant and ownership attempt its local answers were typed under. */
  private scopes: Record<string, string> = {};
  private id = '';
  @ViewChildren(WorkflowSelectedFormComponent)
  selectedForms!: QueryList<WorkflowSelectedFormComponent>;
  private pending: { fingerprint: string; id: string } | null = null;
  private loadSequence = 0;
  t(en: string, ar: string) {
    return this.locale.locale() === 'ar' ? ar : en;
  }
  statusLabel(status?: WorkspaceBusinessStatus | null) {
    return status ? this.t(status.nameEn, status.nameAr) : this.t('Not configured', 'غير محددة');
  }
  statusHistory(event: WorkspaceDetail['history'][number]) {
    if (
      !event.payloadJson ||
      !['BusinessStatusChanged', 'BranchStatusProposed', 'JoinStatusResolved'].includes(event.type)
    )
      return null;
    try {
      return JSON.parse(event.payloadJson) as {
        level: string;
        previous?: string;
        current?: string;
        rule: string;
        transitionKey?: string;
        versionId: string;
      };
    } catch {
      return null;
    }
  }
  canManage() {
    return (
      this.auth.roles().includes('Administrator') || this.auth.hasAnyPermission('ManageDefinitions')
    );
  }
  ngOnInit() {
    this.route.paramMap.pipe(takeUntilDestroyed(this.destroy)).subscribe((params) => {
      this.id = params.get('id') || '';
      this.detail.set(null);
      this.demoActor = '';
      this.load();
    });
    interval(4000)
      .pipe(takeUntilDestroyed(this.destroy))
      .subscribe(() => {
        if (!this.busy() && !this.loading()) this.load(true);
      });
  }
  load(quiet = false) {
    const sequence = ++this.loadSequence;
    this.loading.set(true);
    this.api
      .detail(this.id, this.demoActor || undefined)
      .pipe(takeUntilDestroyed(this.destroy))
      .subscribe({
        next: (d) => {
          if (sequence !== this.loadSequence) return;
          for (const run of d.tree)
            for (const activity of run.activities)
              for (const entry of activity.tasks) {
                const id = entry.task.id!;
                if (this.visits[id] !== entry.task.formVisitId) {
                  this.visits[id] = entry.task.formVisitId;
                  this.formValues[id] = { ...entry.task.formValues };
                }
                // Another actor or ownership attempt (reassign, release, delegate) never inherits what was typed under
                // the previous one; a claim by the same actor keeps the same attempt and so keeps the edits.
                const scope = JSON.stringify([this.demoActor, entry.task.formDraftKey ?? null]);
                if (this.scopes[id] !== undefined && this.scopes[id] !== scope)
                  this.formValues[id] = { ...entry.task.formValues };
                this.scopes[id] = scope;
                if (
                  entry.task.status === 'Completed' &&
                  JSON.stringify(this.formValues[id]) !== JSON.stringify(entry.task.formValues)
                )
                  this.formValues[id] = { ...entry.task.formValues };
                this.formValues[id] ??= { ...entry.task.formValues };
                this.comments[id] ??= '';
              }
          this.detail.set(d);
          this.routingApi
            .progress(this.id)
            .pipe(takeUntilDestroyed(this.destroy))
            .subscribe({
              next: (rows) => {
                if (sequence === this.loadSequence) this.coordination.set(rows);
              },
              error: () => {
                if (sequence === this.loadSequence) this.coordination.set([]);
              },
            });
          this.loading.set(false);
          if (!quiet) this.error.set('');
        },
        error: (e) => {
          if (sequence !== this.loadSequence) return;
          this.loading.set(false);
          this.error.set(e.error?.message || 'Could not load instance.');
        },
      });
  }
  /** Why a Preparing item cannot be acted on yet — not the generic "completed or claimed by another user". */
  preparingNote(entry: WorkspaceTask) {
    const receipt = this.invocations().find(
      (i) =>
        i.executionKind === 'Step' &&
        i.originActivityId === entry.task.activityInstanceId &&
        !['Completed', 'Cancelled'].includes(i.status),
    );
    return preparingReason((en, ar) => this.t(en, ar), receipt);
  }
  sourceName(id: string) {
    for (const run of this.detail()?.tree || []) {
      const activity = run.activities.find((a) => a.id === id);
      if (activity) return activity.name;
    }
    return id;
  }
  children(instance: string, activity: string): WorkspaceExecution[] {
    return (
      this.detail()?.tree.filter(
        (x) => x.parentInstanceId === instance && x.parentActivityInstanceId === activity,
      ) || []
    );
  }
  /** The organization location level by level, in the shared hierarchy's terms and the reader's language. */
  location(parts: WorkspaceLocationPart[]) {
    return parts
      .map(
        (p) =>
          `${this.translate.instant(LEVEL_LABEL_KEYS[p.level] ?? p.level)}: ${(this.locale.locale() === 'ar' ? p.nameAr || p.nameEn : p.nameEn || p.nameAr) || p.code}`,
      )
      .join(' · ');
  }
  comment(raw?: string) {
    try {
      return JSON.parse(raw || '{}').comment || '';
    } catch {
      return '';
    }
  }
  overdue(due: string, status: string) {
    return status === 'Active' && Date.parse(due) < Date.now();
  }
  phase(value?: string) {
    const labels: Record<string, string> = {
      WaitingForChild: this.t('Waiting for child workflow', 'بانتظار سير العمل الفرعي'),
      AwaitingApproval: this.t('Awaiting approval', 'بانتظار الاعتماد'),
      WaitingForEnterEvents: this.t('Processing entry events', 'معالجة أحداث الدخول'),
      WaitingForOutcomeEvents: this.t('Processing required events', 'معالجة الأحداث المطلوبة'),
    };
    return value ? labels[value] || value : '';
  }
  act(entry: WorkspaceTask, action: string) {
    if (this.busy() || !entry.task.id) return;
    const renderer = this.selectedForms?.find((f) => f.workItemId === entry.task.id);
    if (
      entry.task.selectedForm &&
      action !== 'comment' &&
      action.toUpperCase() !== 'REJECT' &&
      (!renderer || !renderer.validate())
    )
      return;
    const body = {
      action,
      formVisitId: entry.task.formVisitId,
      comment: this.comments[entry.task.id],
      formValues: entry.task.selectedForm ? renderer?.payload() : this.formValues[entry.task.id],
      demoActorId: this.demoActor || undefined,
    };
    const fingerprint = JSON.stringify({ id: entry.task.id, ...body });
    if (this.pending?.fingerprint !== fingerprint)
      this.pending = { fingerprint, id: crypto.randomUUID() };
    this.busy.set(true);
    this.error.set('');
    this.api.act(entry.task.id, { ...body, requestId: this.pending!.id }).subscribe({
      next: () => {
        this.pending = null;
        this.comments[entry.task.id!] = '';
        // A comment leaves the form open; every other action submitted it, so its draft is finished.
        if (action !== 'comment') this.memory.forget(entry.task.id!);
        this.busy.set(false);
        this.load();
      },
      error: (e) => {
        this.busy.set(false);
        this.error.set(e.error?.message || 'Action could not be completed.');
      },
    });
  }
  retry(id: string) {
    this.busy.set(true);
    this.integrations.replay(id).subscribe({
      next: () => {
        this.busy.set(false);
        this.load();
      },
      error: (e) => {
        this.busy.set(false);
        this.error.set(e.error?.message || 'Retry failed.');
      },
    });
  }
}
