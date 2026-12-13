import { DatePipe } from '@angular/common';
import {
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  model,
  output,
  signal,
  untracked,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { PrimeTemplate } from 'primeng/api';
import { ButtonModule } from 'primeng/button';
import { DialogModule } from 'primeng/dialog';
import { MessageModule } from 'primeng/message';
import { ProgressBar } from 'primeng/progressbar';
import { SelectButton } from 'primeng/selectbutton';
import { TableModule } from 'primeng/table';
import { Tag } from 'primeng/tag';
import { forkJoin } from 'rxjs';
import { OperationsApiService, apiErrorMessage } from '@ops/core/api/operations-api.service';
import { OperationsMainData, OperationsTaskRow } from '@ops/core/api/operations.models';
import { AuthStore } from '@ops/core/auth/auth.store';
import { PERMISSIONS, mayDo } from '@ops/core/auth/permissions';
import { LocaleService } from '@ops/core/i18n/locale.service';
import { PRIORITIES } from './instance-fields.component';
import { MoreInfoDialogComponent } from './more-info-dialog.component';
import { MoreInfoSource, hasTaskTypeMoreInfo } from './task-types';
import {
  AssignmentState,
  TagSeverity,
  assignmentState,
  isOpenTask,
  isSuccessStatus,
  isTerminalStatus,
  locationText,
  businessStatusName,
  distinctStatusName,
  statusSeverity,
  statusView,
  taskNeedsMe,
} from './task-display';

type TaskView = 'all' | 'open' | 'done';

/** How often the popup re-reads the field activity while it is open. */
const REFRESH_MS = 30_000;

/**
 * One field activity (a request and its sub-workflows) with every task it holds, open and done, in a
 * resizable popup: the place to follow the activity as a whole. Picking a task asks the host to open it.
 */
@Component({
  selector: 'ops-field-activity-dialog',
  standalone: true,
  imports: [
    DatePipe,
    FormsModule,
    RouterLink,
    PrimeTemplate,
    ButtonModule,
    DialogModule,
    MessageModule,
    ProgressBar,
    SelectButton,
    TableModule,
    Tag,
    MoreInfoDialogComponent,
  ],
  template: `
    <p-dialog
      [visible]="visible()"
      (visibleChange)="visible.set($event)"
      [header]="t('Field activity', 'النشاط الميداني') + (reference() ? ' · ' + reference() : '')"
      [modal]="true"
      [maximizable]="true"
      [draggable]="true"
      [resizable]="true"
      [style]="{ width: '1100px', height: '80vh', minWidth: '420px', minHeight: '320px' }"
      [contentStyle]="{ overflow: 'auto' }"
      [breakpoints]="{ '960px': '95vw' }"
    >
      @if (error()) {
        <p-message severity="error" [text]="error()" styleClass="w-full" />
      } @else {
        <div class="flex flex-col gap-4">
          <!-- Summary banner, as on the request details. -->
          <div
            class="flex flex-wrap items-center gap-3 rounded-xl border border-[var(--app-border)] bg-[var(--app-surface-alt)] px-4 py-3"
          >
            <span class="font-mono text-lg font-semibold tracking-tight">{{
              reference() || main()?.reference || '—'
            }}</span>
            @if (main(); as m) {
              <p-tag [value]="label(m.status)" [severity]="severity(m.status)" />
              @if (requestStatus(); as status) {
                <span
                  class="app-badge app-badge--brand"
                  [attr.title]="t('Activity status', 'حالة النشاط')"
                  ><i class="pi pi-flag text-[0.65rem]"></i> {{ status }}</span
                >
              }
              <p-tag
                [value]="priorityLabel(m.priority)"
                [severity]="prioritySeverity(m.priority)"
              />
            }
            @if (overdueCount() > 0) {
              <p-tag [value]="t('Overdue', 'متأخرة') + ' · ' + overdueCount()" severity="danger" />
            }
            @if (mineCount() > 0) {
              <p-tag
                [value]="t('Waiting for you', 'بانتظارك') + ' · ' + mineCount()"
                severity="warn"
                icon="pi pi-bolt"
              />
            }
            <div class="ms-auto flex items-center gap-2">
              @if (updatedAt(); as at) {
                <span class="text-xs text-[var(--p-text-muted-color)]"
                  >{{ t('Updated', 'آخر تحديث') }} {{ at | date: 'HH:mm:ss' }}</span
                >
              }
              <p-button
                icon="pi pi-refresh"
                severity="secondary"
                [outlined]="true"
                size="small"
                [loading]="loading()"
                [ariaLabel]="t('Refresh', 'تحديث')"
                (onClick)="load()"
              />
              @if (canOpenFieldActivityMoreInfo()) {
                <p-button
                  icon="pi pi-info-circle"
                  [label]="t('More Info', 'معلومات إضافية')"
                  severity="secondary"
                  [outlined]="true"
                  size="small"
                  (onClick)="openFieldActivityMoreInfo()"
                />
              }
              @if (instanceId(); as id) {
                <a
                  pButton
                  [routerLink]="['/instances', id]"
                  icon="pi pi-external-link"
                  [label]="t('Full details', 'التفاصيل الكاملة')"
                  severity="secondary"
                  [outlined]="true"
                  size="small"
                  (click)="visible.set(false)"
                ></a>
              }
            </div>
          </div>

          <div class="grid grid-cols-2 gap-3 text-sm md:grid-cols-4">
            <div class="rounded-xl border border-[var(--app-border)] p-3">
              <div class="text-xs text-[var(--p-text-muted-color)]">
                {{ t('Workflow', 'مسار العمل') }}
              </div>
              <div class="font-medium">{{ workflowName() || '—' }}</div>
            </div>
            <div class="rounded-xl border border-[var(--app-border)] p-3">
              <div class="text-xs text-[var(--p-text-muted-color)]">
                {{ t('Location', 'الموقع') }}
              </div>
              <div class="font-medium">{{ main() ? location(main()!) : '—' }}</div>
            </div>
            <div class="rounded-xl border border-[var(--app-border)] p-3">
              <div class="text-xs text-[var(--p-text-muted-color)]">
                {{ t('Due', 'الاستحقاق') }}
              </div>
              <div class="font-medium">
                {{ main()?.dueAt ? (main()!.dueAt | date: 'yyyy-MM-dd HH:mm') : '—' }}
              </div>
            </div>
            <div class="rounded-xl border border-[var(--app-border)] p-3">
              <div class="flex items-baseline justify-between text-xs">
                <span class="text-[var(--p-text-muted-color)]">{{
                  t('Tasks completed', 'المهام المنجزة')
                }}</span>
                <span class="font-semibold">{{ doneCount() }} / {{ countable() }}</span>
              </div>
              <p-progressbar
                [value]="progress()"
                [showValue]="false"
                styleClass="mt-2 h-2"
                [attr.aria-label]="t('Progress', 'التقدم')"
              />
            </div>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-2">
            <h3 class="text-sm font-semibold">{{ t('Tasks', 'المهام') }}</h3>
            <p-selectbutton
              [options]="viewOptions()"
              optionLabel="label"
              optionValue="value"
              [ngModel]="view()"
              (ngModelChange)="view.set($event)"
              [allowEmpty]="false"
              size="small"
              [ariaLabel]="t('Show', 'عرض')"
            />
          </div>

          <p-table
            [value]="shown()"
            [loading]="loading() && tasks() === null"
            dataKey="workItemId"
            styleClass="app-table p-datatable-sm p-datatable-striped"
            [rowHover]="true"
            [scrollable]="true"
            [tableStyle]="{ 'min-width': '60rem' }"
          >
            <ng-template pTemplate="header">
              <tr>
                <th>{{ t('Task', 'المهمة') }}</th>
                <th>{{ t('Sub-workflow', 'المسار الفرعي') }}</th>
                <th>{{ t('Status', 'الحالة') }}</th>
                <th>{{ t('Assigned to', 'مسندة إلى') }}</th>
                <th>{{ t('Due', 'الاستحقاق') }}</th>
                <th>{{ t('Created', 'الإنشاء') }}</th>
                <th>{{ t('Completed', 'الإنجاز') }}</th>
                <th class="w-12">
                  <span class="sr-only">{{ t('More Info', 'معلومات إضافية') }}</span>
                </th>
              </tr>
            </ng-template>
            <ng-template pTemplate="body" let-task>
              <tr
                class="cursor-pointer"
                tabindex="0"
                (click)="openTask.emit(task)"
                (keydown.enter)="openTask.emit(task)"
              >
                <td>
                  <div class="flex items-center gap-2">
                    @if (needsMe(task)) {
                      <span
                        class="h-2 w-2 shrink-0 rounded-full bg-[var(--p-primary-color)]"
                        [attr.title]="t('Waiting for you', 'بانتظارك')"
                      ></span>
                    }
                    <span class="font-medium">{{ task.stepName }}</span>
                  </div>
                  @if (task.phase) {
                    <div class="text-xs text-[var(--p-text-muted-color)]">{{ task.phase }}</div>
                  }
                </td>
                <td class="text-[var(--p-text-muted-color)]">{{ task.executionName || '—' }}</td>
                <td>
                  <div class="flex flex-wrap items-center gap-1">
                    <p-tag [value]="label(task.status)" [severity]="severity(task.status)" />
                    @if (stepStatus(task); as status) {
                      <span
                        class="app-badge app-badge--brand"
                        [attr.title]="t('Step status', 'حالة الخطوة')"
                        ><i class="pi pi-flag text-[0.65rem]"></i> {{ status }}</span
                      >
                    }
                    @if (task.overdue) {
                      <p-tag [value]="t('Overdue', 'متأخرة')" severity="danger" />
                    }
                  </div>
                </td>
                <td>
                  @if (assignment(task); as assignment) {
                    <span class="inline-flex flex-wrap items-center gap-2">
                      <p-tag [value]="assignment.label" [severity]="assignment.severity" />
                      @if (assignment.name) {
                        <span>{{ assignment.name }}</span>
                      }
                    </span>
                  } @else {
                    {{ task.completedByName || task.claimedByName || '—' }}
                  }
                </td>
                <td>
                  @if (task.dueAt) {
                    <span
                      [class.font-semibold]="task.overdue"
                      [class.text-red-600]="task.overdue"
                      >{{ task.dueAt | date: 'yyyy-MM-dd HH:mm' }}</span
                    >
                  } @else {
                    —
                  }
                </td>
                <td class="whitespace-nowrap">{{ task.createdAt | date: 'yyyy-MM-dd HH:mm' }}</td>
                <td>
                  @if (task.completedAt) {
                    <div class="whitespace-nowrap">
                      {{ task.completedAt | date: 'yyyy-MM-dd HH:mm' }}
                    </div>
                    <div class="text-xs text-[var(--p-text-muted-color)]">
                      {{ task.completedByName || '' }}
                      @if (task.actionTaken) {
                        <span class="app-badge app-badge--code ms-1">{{ task.actionTaken }}</span>
                      }
                    </div>
                  } @else {
                    —
                  }
                </td>
                <td class="text-end">
                  @if (showMoreInfo(task)) {
                    <p-button
                      icon="pi pi-info-circle"
                      [rounded]="true"
                      [text]="true"
                      severity="secondary"
                      size="small"
                      [ariaLabel]="t('More Info', 'معلومات إضافية')"
                      [attr.title]="t('More Info', 'معلومات إضافية')"
                      (onClick)="openMoreInfo($event, task)"
                      (keydown.enter)="$event.stopPropagation()"
                    />
                  }
                </td>
              </tr>
            </ng-template>
            <ng-template pTemplate="emptymessage">
              <tr>
                <td colspan="8" class="p-6 text-center text-[var(--p-text-muted-color)]">
                  <i class="pi pi-inbox mb-2 block text-2xl opacity-60"></i>
                  {{ t('No tasks to show.', 'لا توجد مهام لعرضها.') }}
                </td>
              </tr>
            </ng-template>
          </p-table>
        </div>
      }
    </p-dialog>
    <ops-more-info-dialog
      [(visible)]="moreInfoVisible"
      [source]="moreInfoSource()"
      [subject]="moreInfoSubject()"
    />
  `,
})
export class FieldActivityDialogComponent {
  private readonly api = inject(OperationsApiService);
  private readonly store = inject(AuthStore);
  protected readonly locale = inject(LocaleService);

  readonly visible = model.required<boolean>();
  /** The request (root or any of its sub-workflows) whose field activity to show. */
  readonly instanceId = input<string | null>(null);
  readonly reference = input<string | null>(null);
  /** Changing it reloads the popup, so it follows actions taken elsewhere on the page. */
  readonly refreshKey = input(0);
  /** A task was picked; the host opens it. */
  readonly openTask = output<OperationsTaskRow>();

  protected readonly tasks = signal<OperationsTaskRow[] | null>(null);
  protected readonly main = signal<OperationsMainData | null>(null);
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  protected readonly updatedAt = signal<Date | null>(null);
  protected readonly view = signal<TaskView>('all');
  /** What the More Info dialog reads: one task's Task Type, or the whole field activity. */
  protected readonly moreInfoSource = signal<MoreInfoSource | null>(null);
  protected readonly moreInfoSubject = signal<string | null>(null);
  protected readonly moreInfoVisible = signal(false);
  private readonly canViewMoreInfo = computed(() => mayDo(this.store, PERMISSIONS.viewInstances));

  protected readonly viewOptions = computed(() => [
    { label: this.t('All', 'الكل'), value: 'all' },
    { label: this.t('Open', 'المفتوحة'), value: 'open' },
    { label: this.t('Done', 'المنجزة'), value: 'done' },
  ]);

  protected readonly shown = computed(() => {
    const all = this.tasks() ?? [];
    const view = this.view();
    return view === 'all'
      ? all
      : all.filter((task) => (view === 'open') === isOpenTask(task.status));
  });

  protected readonly workflowName = computed(() => this.tasks()?.[0]?.workflowName ?? '');
  /** Cancelled tasks never ran, so they count neither as work nor as progress. */
  protected readonly countable = computed(
    () =>
      (this.tasks() ?? []).filter((t) => !isTerminalStatus(t.status) || isSuccessStatus(t.status))
        .length,
  );
  protected readonly doneCount = computed(
    () => (this.tasks() ?? []).filter((t) => isSuccessStatus(t.status)).length,
  );
  protected readonly progress = computed(() =>
    this.countable() ? Math.round((this.doneCount() / this.countable()) * 100) : 0,
  );
  protected readonly overdueCount = computed(
    () => (this.tasks() ?? []).filter((t) => t.overdue).length,
  );
  protected readonly mineCount = computed(
    () => (this.tasks() ?? []).filter((t) => taskNeedsMe(t)).length,
  );

  private timer: ReturnType<typeof setInterval> | null = null;
  private loadToken = 0;
  private loadedId: string | null = null;

  constructor() {
    // Load on open, on another activity, and whenever the host asks; poll while open.
    effect(() => {
      const open = this.visible();
      const id = this.instanceId();
      this.refreshKey();
      untracked(() => {
        this.stopPolling();
        if (!open || !id) return;
        this.load(id !== this.loadedId);
        this.timer = setInterval(() => this.load(), REFRESH_MS);
      });
    });
    inject(DestroyRef).onDestroy(() => this.stopPolling());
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

  protected priorityLabel(priority: string): string {
    const known = PRIORITIES.find((p) => p.value === priority);
    return known ? this.t(known.en, known.ar) : priority;
  }

  protected prioritySeverity(priority: string): TagSeverity {
    return (PRIORITIES.find((p) => p.value === priority)?.severity ?? 'info') as TagSeverity;
  }

  protected location(main: OperationsMainData): string {
    return locationText(main.location);
  }

  /** How an open task is held; null for a finished one, which shows who completed it. */
  protected assignment(task: OperationsTaskRow): AssignmentState | null {
    return isOpenTask(task.status) ? assignmentState(task, this.locale.locale()) : null;
  }

  protected needsMe(task: OperationsTaskRow): boolean {
    return taskNeedsMe(task);
  }

  /** Re-reads the activity; `reset` clears what an earlier activity left on screen first. */
  protected load(reset = false): void {
    const id = this.instanceId();
    if (!id) return;
    if (reset) {
      this.tasks.set(null);
      this.main.set(null);
      this.updatedAt.set(null);
      this.view.set('all');
    }
    const token = ++this.loadToken;
    this.loading.set(true);
    this.error.set('');
    forkJoin({ tasks: this.api.fieldActivityTasks(id), main: this.api.mainData(id) }).subscribe({
      next: ({ tasks, main }) => {
        if (token !== this.loadToken) return;
        this.loadedId = id;
        this.tasks.set(tasks);
        this.main.set(main);
        this.updatedAt.set(new Date());
        this.loading.set(false);
      },
      error: (e) => {
        if (token !== this.loadToken) return;
        this.loading.set(false);
        this.error.set(
          apiErrorMessage(
            e,
            this.t(
              'This field activity could not be loaded, or it is outside your coverage.',
              'تعذر تحميل هذا النشاط الميداني، أو أنه خارج نطاقك.',
            ),
          ),
        );
      },
    });
  }

  private stopPolling(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** The field activity's More Info needs ViewInstances and its root, which the task list carries. */
  protected readonly canOpenFieldActivityMoreInfo = computed(
    () => this.canViewMoreInfo() && !!this.tasks()?.[0]?.rootInstanceId,
  );

  /** The field activity's status, as the workflow runtime last set it; every task row carries it. */
  protected readonly requestStatus = computed(() => {
    const name = businessStatusName(this.tasks()?.[0]?.requestBusinessStatus, this.locale.locale());
    const engine = this.main()?.status;
    return engine ? distinctStatusName(name, this.label(engine)) : name;
  });

  /** The task's step status, as the workflow last set it. */
  protected stepStatus(task: OperationsTaskRow): string | null {
    return distinctStatusName(
      businessStatusName(task.businessStatus, this.locale.locale()),
      this.label(task.status),
    );
  }

  protected showMoreInfo(task: OperationsTaskRow): boolean {
    return this.canViewMoreInfo() && hasTaskTypeMoreInfo(task);
  }

  /** Opens the task's Task Type More Info without opening the task itself. */
  protected openMoreInfo(event: Event, task: OperationsTaskRow): void {
    event.stopPropagation();
    this.moreInfoSource.set({ kind: 'task', workItemId: task.workItemId });
    this.moreInfoSubject.set(task.stepName);
    this.moreInfoVisible.set(true);
  }

  /** Opens the More Info of every Task Type the field activity has started. */
  protected openFieldActivityMoreInfo(): void {
    const root = this.tasks()?.[0]?.rootInstanceId;
    if (!root) return;
    this.moreInfoSource.set({ kind: 'instance', instanceId: root });
    this.moreInfoSubject.set(this.reference() || this.main()?.reference || null);
    this.moreInfoVisible.set(true);
  }
}
