import { Component, OnInit, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { OperationsApiService, apiErrorMessage } from '@ops/core/api/operations-api.service';
import { OperationsSummary } from '@ops/core/api/operations.models';
import { AuthStore } from '@ops/core/auth/auth.store';
import { LocaleService } from '@ops/core/i18n/locale.service';

interface Tile {
  en: string;
  ar: string;
  value: number;
  accent: string;
}

@Component({
  selector: 'ops-dashboard',
  standalone: true,
  imports: [RouterLink],
  template: `
    <div class="space-y-6">
      <div>
        <h1 class="text-2xl font-bold">{{ t('Welcome', 'مرحباً') }}, {{ store.userName() }}</h1>
        <p class="text-sm text-slate-500 dark:text-slate-400">
          {{ t('Your work at a glance.', 'نظرة سريعة على عملك.') }}
        </p>
      </div>

      @if (error()) {
        <p role="alert" class="ops-card p-4 text-sm text-red-600">{{ error() }}</p>
      } @else if (!summary()) {
        <p class="text-sm text-slate-500">{{ t('Loading…', 'جارٍ التحميل…') }}</p>
      } @else {
        <div class="grid grid-cols-2 gap-4 lg:grid-cols-4">
          @for (tile of tiles(); track tile.en) {
            <div class="ops-card p-5">
              <p
                class="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400"
              >
                {{ t(tile.en, tile.ar) }}
              </p>
              <p class="mt-2 text-3xl font-bold" [class]="tile.accent">{{ tile.value }}</p>
            </div>
          }
        </div>

        <section class="ops-card">
          <div
            class="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800"
          >
            <h2 class="font-semibold">{{ t('Workflows', 'مسارات العمل') }}</h2>
            <a routerLink="/tasks" class="text-sm font-semibold text-primary-600 hover:underline">{{
              t('Open tasks', 'فتح المهام')
            }}</a>
          </div>
          @if (summary()!.workflows.length === 0) {
            <p class="p-5 text-sm text-slate-500">
              {{
                t(
                  'No published workflows are available in your coverage.',
                  'لا توجد مسارات عمل منشورة ضمن نطاقك.'
                )
              }}
            </p>
          } @else {
            <ul class="divide-y divide-slate-200 dark:divide-slate-800">
              @for (workflow of summary()!.workflows; track workflow.definitionId) {
                <li>
                  <a
                    [routerLink]="['/tasks', workflow.definitionId]"
                    class="flex items-center justify-between gap-4 px-5 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/50"
                  >
                    <span class="font-medium">{{
                      locale.name(workflow.name, workflow.nameAr)
                    }}</span>
                    <span class="flex gap-4 text-sm text-slate-500 dark:text-slate-400">
                      <span
                        ><b class="text-primary-600">{{ workflow.active }}</b>
                        {{ t('active', 'نشطة') }}</span
                      >
                      <span
                        ><b class="text-emerald-600">{{ workflow.completed }}</b>
                        {{ t('completed', 'مكتملة') }}</span
                      >
                    </span>
                  </a>
                </li>
              }
            </ul>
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

  protected tiles(): Tile[] {
    const s = this.summary()!;
    return [
      { en: 'Available to me', ar: 'متاحة لي', value: s.availableToMe, accent: 'text-primary-600' },
      { en: 'In my hands', ar: 'قيد عملي', value: s.claimedByMe, accent: 'text-violet-600' },
      { en: 'Overdue tasks', ar: 'مهام متأخرة', value: s.overdue, accent: 'text-red-600' },
      {
        en: 'Started by me',
        ar: 'بدأتها أنا',
        value: s.startedByMe,
        accent: 'text-slate-700 dark:text-slate-200',
      },
      {
        en: 'Open tasks',
        ar: 'المهام المفتوحة',
        value: s.openTasks,
        accent: 'text-slate-700 dark:text-slate-200',
      },
      {
        en: 'Active instances',
        ar: 'النسخ النشطة',
        value: s.activeInstances,
        accent: 'text-primary-600',
      },
      {
        en: 'Completed instances',
        ar: 'النسخ المكتملة',
        value: s.completedInstances,
        accent: 'text-emerald-600',
      },
    ];
  }
}
