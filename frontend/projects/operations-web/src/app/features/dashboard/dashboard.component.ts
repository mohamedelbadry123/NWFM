import { Component, OnInit, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ProgressSpinner } from 'primeng/progressspinner';
import { OperationsApiService, apiErrorMessage } from '@ops/core/api/operations-api.service';
import { OperationsSummary, OperationsWorkflowCount } from '@ops/core/api/operations.models';
import { AuthStore } from '@ops/core/auth/auth.store';
import { LocaleService } from '@ops/core/i18n/locale.service';
import { OpsKpiCardComponent, OpsKpiTone, OpsPageHeaderComponent } from '@ops/shared/ui/ops-ui';

interface Tile {
  en: string;
  ar: string;
  value: number;
  hintEn: string;
  hintAr: string;
  tone: OpsKpiTone;
}

/** Laid out like the management app's workflow overview: header card, KPI tiles, workflow cards. */
@Component({
  selector: 'ops-dashboard',
  standalone: true,
  imports: [RouterLink, ProgressSpinner, OpsPageHeaderComponent, OpsKpiCardComponent],
  template: `
    <div class="space-y-6 p-5 sm:p-6">
      <ops-page-header
        [eyebrow]="t('Operations', 'العمليات')"
        [title]="t('Welcome', 'مرحباً') + ', ' + (store.userName() ?? '')"
        [subtitle]="
          t(
            'Your tasks and the requests you follow, at a glance.',
            'مهامك والطلبات التي تتابعها في لمحة.'
          )
        "
      >
        <a routerLink="/tasks" class="wf-btn-primary">
          <i class="pi pi-check-square"></i>{{ t('Go to tasks', 'الذهاب إلى المهام') }}
        </a>
      </ops-page-header>

      @if (error()) {
        <p
          role="alert"
          class="rounded-xl border p-4 text-sm"
          style="background: var(--acc-danger-bg); color: var(--acc-danger-fg); border-color: var(--acc-danger-fg)"
        >
          {{ error() }}
        </p>
      } @else if (!summary()) {
        <div class="flex justify-center p-10">
          <p-progress-spinner
            strokeWidth="4"
            [style]="{ width: '48px', height: '48px' }"
            [attr.aria-label]="t('Loading…', 'جارٍ التحميل…')"
          />
        </div>
      } @else {
        <div class="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          @for (tile of tiles(); track tile.en) {
            <ops-kpi-card
              [label]="t(tile.en, tile.ar)"
              [value]="tile.value"
              [hint]="t(tile.hintEn, tile.hintAr)"
              [tone]="tile.tone"
            />
          }
        </div>

        <section>
          <div class="mb-3 flex items-center justify-between gap-3">
            <h2
              class="text-sm font-semibold uppercase tracking-widest text-ink-500 dark:text-ink-300"
            >
              {{ t('Workflows', 'مسارات العمل') }}
            </h2>
            <a
              routerLink="/tasks"
              class="text-xs font-medium text-primary hover:text-primary-400"
              >{{ t('Open tasks', 'فتح المهام') }}</a
            >
          </div>
          @if (summary()!.workflows.length === 0) {
            <div class="wf-card p-8 text-center text-sm wf-muted">
              <i class="pi pi-inbox mb-2 block text-4xl opacity-60"></i>
              {{
                t(
                  'No published workflows are available in your coverage.',
                  'لا توجد مسارات عمل منشورة ضمن نطاقك.'
                )
              }}
            </div>
          } @else {
            <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
              @for (workflow of summary()!.workflows; track workflow.definitionId) {
                <a
                  [routerLink]="['/tasks', workflow.definitionId]"
                  class="group wf-card p-4 transition-all hover:-translate-y-0.5 hover:border-primary/50 hover:shadow-lg hover:shadow-black/20"
                >
                  <div class="mb-3 flex items-center justify-between gap-2">
                    <span
                      class="inline-flex size-9 items-center justify-center rounded-xl bg-primary/15 text-xs font-bold text-primary-700 dark:bg-primary/20 dark:text-primary-200"
                    >
                      {{ initial(workflow) }}
                    </span>
                    <span
                      class="text-ink-400 transition-colors group-hover:text-primary-200 rtl:rotate-180"
                      aria-hidden="true"
                      >→</span
                    >
                  </div>
                  <h3 class="text-sm font-semibold text-ink-900 dark:text-white">
                    {{ locale.name(workflow.name, workflow.nameAr) }}
                  </h3>
                  <div class="mt-2 flex flex-wrap gap-2">
                    <span class="app-badge app-badge--brand"
                      >{{ workflow.active }} {{ t('active', 'نشطة') }}</span
                    >
                    <span class="app-badge app-badge--success"
                      >{{ workflow.completed }} {{ t('completed', 'مكتملة') }}</span
                    >
                  </div>
                </a>
              }
            </div>
          }
        </section>
      }
    </div>
  `,
})
export class DashboardComponent implements OnInit {
  protected readonly locale = inject(LocaleService);
  protected readonly store = inject(AuthStore);
  private readonly api = inject(OperationsApiService);

  protected readonly summary = signal<OperationsSummary | null>(null);
  protected readonly error = signal('');

  protected t(en: string, ar: string): string {
    return this.locale.t(en, ar);
  }

  ngOnInit(): void {
    this.api.dashboard().subscribe({
      next: (s) => this.summary.set(s),
      error: (e) =>
        this.error.set(
          apiErrorMessage(
            e,
            this.t('The dashboard could not be loaded.', 'تعذر تحميل لوحة المعلومات.'),
          ),
        ),
    });
  }

  protected initial(workflow: OperationsWorkflowCount): string {
    return (this.locale.name(workflow.name, workflow.nameAr).trim().charAt(0) || 'W').toUpperCase();
  }

  protected tiles(): Tile[] {
    const s = this.summary()!;
    return [
      {
        en: 'Available to me',
        ar: 'متاحة لي',
        value: s.availableToMe,
        hintEn: 'Tasks you can pick up',
        hintAr: 'مهام يمكنك استلامها',
        tone: 'primary',
      },
      {
        en: 'In my hands',
        ar: 'قيد عملي',
        value: s.claimedByMe,
        hintEn: 'Tasks you have claimed',
        hintAr: 'مهام استلمتها',
        tone: 'success',
      },
      {
        en: 'Overdue tasks',
        ar: 'مهام متأخرة',
        value: s.overdue,
        hintEn: 'Past their due time',
        hintAr: 'تجاوزت موعد استحقاقها',
        tone: s.overdue > 0 ? 'danger' : 'default',
      },
      {
        en: 'Started by me',
        ar: 'بدأتها أنا',
        value: s.startedByMe,
        hintEn: 'Requests you started',
        hintAr: 'طلبات بدأتها',
        tone: 'default',
      },
      {
        en: 'Open tasks',
        ar: 'المهام المفتوحة',
        value: s.openTasks,
        hintEn: 'Across your coverage',
        hintAr: 'ضمن نطاقك',
        tone: 'warning',
      },
      {
        en: 'Active instances',
        ar: 'النسخ النشطة',
        value: s.activeInstances,
        hintEn: 'Requests still in progress',
        hintAr: 'طلبات ما زالت قيد التنفيذ',
        tone: 'primary',
      },
      {
        en: 'Completed instances',
        ar: 'النسخ المكتملة',
        value: s.completedInstances,
        hintEn: 'Requests that finished',
        hintAr: 'طلبات اكتملت',
        tone: 'success',
      },
    ];
  }
}
