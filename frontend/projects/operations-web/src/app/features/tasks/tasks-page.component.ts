import { DatePipe } from '@angular/common';
import {
  Component,
  OnInit,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { OperationsApiService, apiErrorMessage } from '@ops/core/api/operations-api.service';
import {
  InstanceStatusFilter,
  OperationsInstanceRow,
  OperationsWorkflow,
} from '@ops/core/api/operations.models';
import { LocaleService } from '@ops/core/i18n/locale.service';
import { ToastService } from '@ops/core/notifications/toast.service';
import { StartInstanceDialogComponent } from './start-instance-dialog.component';
import {
  TONE_CLASSES,
  currentStepName,
  locationText,
  needsMe,
  statusView,
  stepHolder,
} from './task-display';

/**
 * One tab per published main workflow in the operator's coverage. Each tab lists that workflow's
 * instances with the step they wait at and who holds it; the operator can start a new one.
 */
@Component({
  selector: 'ops-tasks-page',
  standalone: true,
  imports: [FormsModule, DatePipe, StartInstanceDialogComponent],
  template: `
    <div class="space-y-5">
      <div class="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 class="text-2xl font-bold">{{ t('Tasks', 'المهام') }}</h1>
          <p class="text-sm text-slate-500 dark:text-slate-400">
            {{
              t(
                'Instances of each main workflow and the step each one is at.',
                'نسخ كل مسار عمل رئيسي والخطوة التي وصلت إليها.'
              )
            }}
          </p>
        </div>
        @if (selected(); as workflow) {
          @if (workflow.canStart) {
            <button type="button" class="ops-btn ops-btn-primary" (click)="starting.set(true)">
              + {{ t('Start new', 'بدء جديد') }}
            </button>
          }
        }
      </div>

      @if (workflowsError()) {
        <p role="alert" class="ops-card p-4 text-sm text-red-600">{{ workflowsError() }}</p>
      } @else if (!workflows()) {
        <p class="text-sm text-slate-500">{{ t('Loading…', 'جارٍ التحميل…') }}</p>
      } @else if (workflows()!.length === 0) {
        <div class="ops-card p-8 text-center text-sm text-slate-500">
          {{
            t(
              'No published main workflows are available in your coverage yet.',
              'لا توجد مسارات عمل رئيسية منشورة ضمن نطاقك بعد.'
            )
          }}
        </div>
      } @else {
        <div class="ops-card overflow-hidden">
          <div
            role="tablist"
            class="flex gap-1 overflow-x-auto border-b border-slate-200 px-2 pt-2 dark:border-slate-800"
          >
            @for (workflow of workflows(); track workflow.id) {
              <button
                type="button"
                role="tab"
                [attr.aria-selected]="workflow.id === selected()?.id"
                class="shrink-0 rounded-t-lg border-b-2 px-4 py-2.5 text-sm font-semibold transition"
                [class]="
                  workflow.id === selected()?.id
                    ? 'border-primary-600 text-primary-700 dark:text-primary-200'
                    : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                "
                (click)="select(workflow.id)"
              >
                {{ locale.name(workflow.name, workflow.nameAr) }}
              </button>
            }
          </div>

          <div
            class="flex flex-wrap items-center gap-3 border-b border-slate-200 p-4 dark:border-slate-800"
          >
            <select
              class="ops-input w-auto"
              [ngModel]="status()"
              (ngModelChange)="status.set($event)"
              [attr.aria-label]="t('Status', 'الحالة')"
            >
              <option value="active">{{ t('Active', 'النشطة') }}</option>
              <option value="completed">{{ t('Completed', 'المكتملة') }}</option>
              <option value="closed">{{ t('Cancelled or failed', 'الملغاة أو الفاشلة') }}</option>
              <option value="all">{{ t('All', 'الكل') }}</option>
            </select>
            <input
              class="ops-input max-w-xs"
              type="search"
              [placeholder]="t('Search by reference', 'البحث بالمرجع')"
              [ngModel]="search()"
              (ngModelChange)="search.set($event)"
            />
            <label class="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                class="h-4 w-4 accent-primary-600"
                [ngModel]="mine()"
                (ngModelChange)="mine.set($event)"
              />
              {{ t('Only work for me', 'المهام الخاصة بي فقط') }}
            </label>
            <button type="button" class="ops-btn ops-btn-ghost ms-auto" (click)="reload()">
              {{ t('Refresh', 'تحديث') }}
            </button>
          </div>

          @if (rowsError()) {
            <p role="alert" class="p-6 text-sm text-red-600">{{ rowsError() }}</p>
          } @else if (loading()) {
            <p class="p-6 text-sm text-slate-500">{{ t('Loading…', 'جارٍ التحميل…') }}</p>
          } @else if (rows().length === 0) {
            <p class="p-8 text-center text-sm text-slate-500">
              {{ t('No instances match these filters.', 'لا توجد نسخ مطابقة لهذه المرشحات.') }}
            </p>
          } @else {
            <div class="overflow-x-auto">
              <table class="w-full min-w-[56rem] text-sm">
                <thead
                  class="bg-slate-50 text-start text-xs uppercase tracking-wide text-slate-500 dark:bg-slate-800/50 dark:text-slate-400"
                >
                  <tr>
                    <th class="px-4 py-3 text-start">{{ t('Reference', 'المرجع') }}</th>
                    <th class="px-4 py-3 text-start">{{ t('Status', 'الحالة') }}</th>
                    <th class="px-4 py-3 text-start">{{ t('Current step', 'الخطوة الحالية') }}</th>
                    <th class="px-4 py-3 text-start">{{ t('Assigned to', 'مسندة إلى') }}</th>
                    <th class="px-4 py-3 text-start">{{ t('Due', 'الاستحقاق') }}</th>
                    <th class="px-4 py-3 text-start">{{ t('Started', 'البدء') }}</th>
                    <th class="px-4 py-3 text-start">{{ t('Location', 'الموقع') }}</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-slate-200 dark:divide-slate-800">
                  @for (row of rows(); track row.id) {
                    <tr
                      class="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50"
                      tabindex="0"
                      (click)="open(row)"
                      (keydown.enter)="open(row)"
                    >
                      <td class="px-4 py-3">
                        <div class="flex items-center gap-2">
                          @if (needsMe(row)) {
                            <span
                              class="h-2 w-2 shrink-0 rounded-full bg-primary-600"
                              [attr.title]="t('Waiting for you', 'بانتظارك')"
                            ></span>
                          }
                          <span class="font-semibold">{{
                            row.reference || '#' + row.id.slice(0, 8)
                          }}</span>
                        </div>
                      </td>
                      <td class="px-4 py-3">
                        <span class="ops-chip" [class]="tone(row.status)">{{
                          label(row.status)
                        }}</span>
                      </td>
                      <td class="px-4 py-3">
                        {{ currentStepName(row) ?? '—' }}
                        @if (row.currentSteps.length > 1) {
                          <span class="text-xs text-slate-500"
                            >+{{ row.currentSteps.length - 1 }}</span
                          >
                        }
                      </td>
                      <td class="px-4 py-3">
                        @if (row.currentSteps[0]; as step) {
                          {{ holder(step) }}
                        } @else {
                          —
                        }
                      </td>
                      <td class="px-4 py-3">
                        @if (row.currentSteps[0]?.dueAt; as due) {
                          <span
                            [class.text-red-600]="row.currentSteps[0]!.overdue"
                            [class.font-semibold]="row.currentSteps[0]!.overdue"
                            >{{ due | date: 'short' }}</span
                          >
                        } @else {
                          —
                        }
                      </td>
                      <td class="px-4 py-3">
                        <div>{{ row.startedAt | date: 'short' }}</div>
                        <div class="text-xs text-slate-500">{{ row.startedByName ?? '' }}</div>
                      </td>
                      <td class="px-4 py-3 text-slate-500">{{ locationText(row.location) }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
        </div>
      }
    </div>

    @if (starting() && selected(); as workflow) {
      <ops-start-instance-dialog
        [workflow]="workflow"
        (closed)="starting.set(false)"
        (started)="started($event)"
      />
    }
  `,
})
export class TasksPageComponent implements OnInit {
  protected readonly locale = inject(LocaleService);
  private readonly api = inject(OperationsApiService);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);

  /** Bound from the `tasks/:workflowId` route; absent on `/tasks`. */
  readonly workflowId = input<string>();

  protected readonly workflows = signal<OperationsWorkflow[] | null>(null);
  protected readonly workflowsError = signal('');
  protected readonly rows = signal<OperationsInstanceRow[]>([]);
  protected readonly rowsError = signal('');
  protected readonly loading = signal(false);
  protected readonly status = signal<InstanceStatusFilter>('active');
  protected readonly search = signal('');
  protected readonly mine = signal(false);
  protected readonly starting = signal(false);

  protected readonly selected = computed(() => {
    const list = this.workflows();
    if (!list?.length) return null;
    return list.find((w) => w.id === this.workflowId()) ?? list[0]!;
  });

  protected readonly needsMe = needsMe;
  protected readonly currentStepName = currentStepName;
  protected readonly locationText = locationText;

  private searchTimer: ReturnType<typeof setTimeout> | null = null;
  private loadToken = 0;

  constructor() {
    // Reload whenever the tab or a filter changes; typing in the search box waits for a pause.
    effect(() => {
      const workflow = this.selected();
      const status = this.status();
      const mine = this.mine();
      const search = this.search();
      if (!workflow) return;
      untracked(() => {
        if (this.searchTimer) clearTimeout(this.searchTimer);
        this.searchTimer = setTimeout(
          () => this.load(workflow.id, status, search, mine),
          search ? 300 : 0,
        );
      });
    });
  }

  ngOnInit(): void {
    this.api.workflows().subscribe({
      next: (list) => this.workflows.set(list),
      error: (e) =>
        this.workflowsError.set(
          apiErrorMessage(e, this.t('Workflows could not be loaded.', 'تعذر تحميل مسارات العمل.')),
        ),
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

  protected holder(step: OperationsInstanceRow['currentSteps'][number]): string {
    return stepHolder(step, this.locale.locale());
  }

  protected select(id: string): void {
    this.router.navigate(['/tasks', id], { replaceUrl: true });
  }

  protected reload(): void {
    const workflow = this.selected();
    if (workflow) this.load(workflow.id, this.status(), this.search(), this.mine());
  }

  protected open(row: OperationsInstanceRow): void {
    this.router.navigate(['/instances', row.id]);
  }

  protected started(instanceId: string): void {
    this.starting.set(false);
    this.toast.success(this.t('Instance started.', 'بدأت النسخة.'));
    this.router.navigate(['/instances', instanceId]);
  }

  private load(
    definitionId: string,
    status: InstanceStatusFilter,
    search: string,
    mine: boolean,
  ): void {
    const token = ++this.loadToken;
    this.loading.set(true);
    this.rowsError.set('');
    this.api.instances(definitionId, { status, search, mine }).subscribe({
      next: (rows) => {
        if (token !== this.loadToken) return;
        this.rows.set(rows);
        this.loading.set(false);
      },
      error: (e) => {
        if (token !== this.loadToken) return;
        this.loading.set(false);
        this.rowsError.set(
          apiErrorMessage(e, this.t('Instances could not be loaded.', 'تعذر تحميل النسخ.')),
        );
      },
    });
  }
}
