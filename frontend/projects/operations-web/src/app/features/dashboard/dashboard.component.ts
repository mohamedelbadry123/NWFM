import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Avatar } from 'primeng/avatar';
import { Button } from 'primeng/button';
import { Card } from 'primeng/card';
import { Message } from 'primeng/message';
import { MeterGroup, MeterItem } from 'primeng/metergroup';
import { ProgressBar } from 'primeng/progressbar';
import { Skeleton } from 'primeng/skeleton';
import { Tag } from 'primeng/tag';
import { OperationsApiService, apiErrorMessage } from '@ops/core/api/operations-api.service';
import { OperationsSummary, OperationsWorkflowCount } from '@ops/core/api/operations.models';
import { AuthStore } from '@ops/core/auth/auth.store';
import { LocaleService } from '@ops/core/i18n/locale.service';

interface Tile {
  en: string;
  ar: string;
  hintEn: string;
  hintAr: string;
  value: number;
  icon: string;
  /** Tailwind classes for the icon disc: one colour per tile, light and dark. */
  tone: string;
}

/** Avatar colours for the workflow list, picked by position. */
const AVATAR_TONES = [
  'bg-blue-100 text-blue-700 dark:bg-blue-500/20 dark:text-blue-200',
  'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-200',
  'bg-violet-100 text-violet-700 dark:bg-violet-500/20 dark:text-violet-200',
  'bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-200',
  'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-200',
  'bg-cyan-100 text-cyan-700 dark:bg-cyan-500/20 dark:text-cyan-200',
];

@Component({
  selector: 'ops-dashboard',
  standalone: true,
  imports: [RouterLink, Avatar, Button, Card, Message, MeterGroup, ProgressBar, Skeleton, Tag],
  template: `
    <div class="space-y-4 p-1 sm:p-2">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="min-w-0">
          <h2 class="text-lg font-semibold">
            {{ t('Welcome', 'مرحباً') }}, {{ store.userName() ?? '' }}
          </h2>
          <p class="text-sm text-[var(--p-text-muted-color)]">
            {{
              t(
                'Your tasks and the requests you follow, at a glance.',
                'مهامك والطلبات التي تتابعها في لمحة.'
              )
            }}
          </p>
        </div>
        <p-button
          [label]="t('Go to tasks', 'الذهاب إلى المهام')"
          icon="pi pi-check-square"
          (onClick)="router.navigate(['/tasks'])"
        />
      </div>

      @if (error()) {
        <p-message severity="error" [text]="error()" styleClass="w-full" />
      } @else if (!summary()) {
        <div class="grid grid-cols-2 gap-3 lg:grid-cols-4">
          @for (i of [1, 2, 3, 4]; track i) {
            <p-skeleton height="6rem" borderRadius="0.75rem" />
          }
        </div>
        <div class="grid grid-cols-1 gap-3 lg:grid-cols-3">
          <p-skeleton height="10rem" borderRadius="0.75rem" />
          <p-skeleton height="10rem" borderRadius="0.75rem" styleClass="lg:col-span-2" />
        </div>
      } @else {
        <div class="grid grid-cols-2 gap-3 lg:grid-cols-4">
          @for (tile of tiles(); track tile.en) {
            <a
              routerLink="/tasks"
              class="block rounded-xl transition-transform hover:-translate-y-0.5"
            >
              <p-card styleClass="h-full">
                <div class="flex items-center gap-3">
                  <span
                    class="inline-flex size-11 shrink-0 items-center justify-center rounded-full {{
                      tile.tone
                    }}"
                  >
                    <i class="pi {{ tile.icon }} text-lg"></i>
                  </span>
                  <div class="min-w-0">
                    <div class="text-2xl font-bold leading-tight">{{ tile.value }}</div>
                    <div class="truncate text-sm font-medium">{{ t(tile.en, tile.ar) }}</div>
                    <div class="truncate text-xs text-[var(--p-text-muted-color)]">
                      {{ t(tile.hintEn, tile.hintAr) }}
                    </div>
                  </div>
                </div>
              </p-card>
            </a>
          }
        </div>

        <div class="grid grid-cols-1 gap-3 lg:grid-cols-3">
          <p-card [header]="t('Requests', 'الطلبات')" styleClass="h-full">
            <p-meterGroup [value]="meter()" [max]="meterMax()" labelPosition="end" />
            <div class="mt-4 flex flex-wrap gap-2">
              <p-tag
                severity="info"
                icon="pi pi-user"
                [value]="t('Started by me', 'بدأتها أنا') + ': ' + summary()!.startedByMe"
              />
              <p-tag
                severity="secondary"
                icon="pi pi-list"
                [value]="t('Total', 'الإجمالي') + ': ' + meterTotal()"
              />
            </div>
          </p-card>

          <p-card [header]="t('Workflows', 'مسارات العمل')" styleClass="h-full lg:col-span-2">
            @if (summary()!.workflows.length === 0) {
              <p-message
                severity="info"
                styleClass="w-full"
                [text]="
                  t(
                    'No published workflows are available in your coverage.',
                    'لا توجد مسارات عمل منشورة ضمن نطاقك.'
                  )
                "
              />
            } @else {
              <ul class="divide-y divide-[var(--app-border)]">
                @for (
                  workflow of summary()!.workflows;
                  track workflow.definitionId;
                  let i = $index
                ) {
                  <li class="flex items-center gap-3 py-2.5">
                    <p-avatar
                      [label]="initial(workflow)"
                      shape="circle"
                      [styleClass]="avatarTone(i) + ' shrink-0 font-semibold'"
                    />
                    <div class="min-w-0 flex-1">
                      <div class="flex flex-wrap items-center gap-2">
                        <span class="truncate font-medium">{{
                          locale.name(workflow.name, workflow.nameAr)
                        }}</span>
                        <p-tag
                          severity="info"
                          [value]="workflow.active + ' ' + t('active', 'نشطة')"
                        />
                        <p-tag
                          severity="success"
                          [value]="workflow.completed + ' ' + t('completed', 'مكتملة')"
                        />
                      </div>
                      <p-progressbar
                        [value]="completion(workflow)"
                        [showValue]="false"
                        styleClass="mt-2 !h-1.5"
                        [attr.aria-label]="t('Completed share', 'نسبة المكتمل')"
                      />
                    </div>
                    <p-button
                      icon="pi pi-arrow-right"
                      styleClass="rtl:rotate-180"
                      [text]="true"
                      [rounded]="true"
                      [ariaLabel]="t('Open', 'فتح')"
                      (onClick)="
                        router.navigate(['/field-activities'], {
                          queryParams: { workflowId: workflow.definitionId },
                        })
                      "
                    />
                  </li>
                }
              </ul>
            }
          </p-card>
        </div>
      }
    </div>
  `,
})
export class DashboardComponent implements OnInit {
  protected readonly locale = inject(LocaleService);
  protected readonly store = inject(AuthStore);
  protected readonly router = inject(Router);
  private readonly api = inject(OperationsApiService);

  protected readonly summary = signal<OperationsSummary | null>(null);
  protected readonly error = signal('');

  protected readonly meterTotal = computed(() => {
    const s = this.summary();
    return s ? s.activeInstances + s.completedInstances : 0;
  });

  /** The meter fills to the total; an empty bar still renders when there is nothing yet. */
  protected readonly meterMax = computed(() => Math.max(this.meterTotal(), 1));

  protected readonly meter = computed<MeterItem[]>(() => {
    const s = this.summary();
    if (!s) return [];
    return [
      {
        label: this.t('In progress', 'قيد التنفيذ'),
        value: s.activeInstances,
        color: '#3b82f6',
        icon: 'pi pi-spinner',
      },
      {
        label: this.t('Completed', 'مكتملة'),
        value: s.completedInstances,
        color: '#10b981',
        icon: 'pi pi-check-circle',
      },
    ];
  });

  protected readonly tiles = computed<Tile[]>(() => {
    const s = this.summary();
    if (!s) return [];
    return [
      {
        en: 'Available to me',
        ar: 'متاحة لي',
        hintEn: 'Tasks you can pick up',
        hintAr: 'مهام يمكنك استلامها',
        value: s.availableToMe,
        icon: 'pi-inbox',
        tone: 'bg-blue-100 text-blue-600 dark:bg-blue-500/20 dark:text-blue-300',
      },
      {
        en: 'In my hands',
        ar: 'قيد عملي',
        hintEn: 'Tasks you have taken',
        hintAr: 'مهام استلمتها',
        value: s.claimedByMe,
        icon: 'pi-user',
        tone: 'bg-emerald-100 text-emerald-600 dark:bg-emerald-500/20 dark:text-emerald-300',
      },
      {
        en: 'Overdue',
        ar: 'متأخرة',
        hintEn: 'Past their due time',
        hintAr: 'تجاوزت موعد استحقاقها',
        value: s.overdue,
        icon: 'pi-clock',
        tone: 'bg-rose-100 text-rose-600 dark:bg-rose-500/20 dark:text-rose-300',
      },
      {
        en: 'Open tasks',
        ar: 'المهام المفتوحة',
        hintEn: 'Across your coverage',
        hintAr: 'ضمن نطاقك',
        value: s.openTasks,
        icon: 'pi-list-check',
        tone: 'bg-amber-100 text-amber-600 dark:bg-amber-500/20 dark:text-amber-300',
      },
    ];
  });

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

  protected avatarTone(index: number): string {
    return AVATAR_TONES[index % AVATAR_TONES.length];
  }

  /** The completed share of a workflow's requests, 0–100. */
  protected completion(workflow: OperationsWorkflowCount): number {
    const total = workflow.active + workflow.completed;
    return total ? Math.round((workflow.completed / total) * 100) : 0;
  }
}
