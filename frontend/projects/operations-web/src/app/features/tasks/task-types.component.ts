import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ButtonModule } from 'primeng/button';
import { Tag } from 'primeng/tag';
import { OperationsApiService } from '@ops/core/api/operations-api.service';
import type { BusinessStatus, TaskTypeMoreInfo } from '@ops/core/api/operations.models';
import { LocaleService } from '@ops/core/i18n/locale.service';
import { businessStatusName, statusSeverity, statusView, TagSeverity } from './task-display';
import { MoreInfoPanelComponent } from './more-info-panel.component';
import { moreInfoLoadFailure, type TaskTypeVisit } from './task-types';

/**
 * The request's Task Types (main activities): each one's progress, business status, the steps
 * waiting inside it and its More Info. Nothing here is fixed: which Task Types, statuses, sections
 * and fields appear is whatever the published workflow sends in the instance response.
 */
@Component({
  selector: 'ops-task-types',
  standalone: true,
  imports: [DatePipe, ButtonModule, Tag, MoreInfoPanelComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (visits().length) {
      <section class="flex flex-col gap-2" data-testid="task-types">
        <h3 class="text-sm font-semibold">{{ t('Task types', 'أنواع المهام') }}</h3>
        @for (visit of visits(); track visit.activity.id) {
          @let activity = visit.activity;
          <article
            class="rounded-xl border border-[var(--app-border)] p-3"
            [class.ops-current]="activity.isCurrentTaskType"
          >
            <div class="flex flex-wrap items-center gap-2">
              <i class="pi pi-briefcase text-[var(--p-primary-color)]"></i>
              <span class="font-semibold" dir="auto">{{ activity.name }}</span>
              <p-tag [value]="label(activity.status)" [severity]="severity(activity.status)" />
              @if (activity.isCurrentTaskType) {
                <span class="app-badge app-badge--brand">{{ t('Current', 'الحالي') }}</span>
              }
              @if (visit.depth > 0) {
                <span class="app-badge app-badge--rule">{{ visit.execution.name }}</span>
              }
              <span class="ms-auto text-xs text-[var(--p-text-muted-color)]">
                {{ activity.startedAt | date: 'yyyy-MM-dd HH:mm' }}
                @if (activity.completedAt) {
                  → {{ activity.completedAt | date: 'yyyy-MM-dd HH:mm' }}
                }
              </span>
            </div>

            <div class="mt-2 flex flex-wrap items-center gap-1.5 text-sm">
              <span class="text-[var(--p-text-muted-color)]"
                >{{ t('Task type status', 'حالة نوع المهمة') }}:</span
              >
              <span class="font-medium" data-testid="task-type-status">{{
                statusName(activity.businessStatus)
              }}</span>
            </div>

            @if (activity.currentSteps?.length) {
              <div class="mt-1 flex flex-wrap items-center gap-1.5 text-sm">
                <span class="text-[var(--p-text-muted-color)]"
                  >{{ t('Current steps', 'الخطوات الحالية') }}:</span
                >
                @for (step of activity.currentSteps!; track step.stepExecutionId) {
                  <span class="app-badge app-badge--neutral" dir="auto"
                    >{{ step.name }}
                    @if (step.businessStatus) {
                      <span class="opacity-70">· {{ statusName(step.businessStatus) }}</span>
                    }
                  </span>
                }
              </div>
            }

            @if (activity.status !== 'Pending') {
              <div class="mt-2">
                <p-button
                  [label]="t('More Info', 'معلومات إضافية')"
                  [icon]="isOpen(activity.id) ? 'pi pi-chevron-up' : 'pi pi-chevron-down'"
                  iconPos="right"
                  severity="secondary"
                  [text]="true"
                  size="small"
                  [ariaExpanded]="isOpen(activity.id)"
                  (onClick)="toggle(activity.id)"
                />
              </div>
              @if (isOpen(activity.id)) {
                <div
                  class="mt-1 rounded-lg border border-[var(--app-border)] bg-[var(--app-surface-alt)] p-3"
                  data-testid="more-info"
                >
                  @if (canRefresh(visit)) {
                    <div class="mb-2 flex items-center justify-end gap-2">
                      @if (refreshFailed().get(activity.id); as failure) {
                        <span class="text-xs text-[var(--p-text-muted-color)]" role="status">{{
                          failure === 'hidden'
                            ? t(
                                'More Info is no longer available to you.',
                                'المعلومات الإضافية لم تعد متاحة لك.'
                              )
                            : t(
                                'More Info could not be refreshed.',
                                'تعذر تحديث المعلومات الإضافية.'
                              )
                        }}</span>
                      }
                      <p-button
                        icon="pi pi-refresh"
                        [rounded]="true"
                        [text]="true"
                        severity="secondary"
                        size="small"
                        [loading]="refreshing().has(activity.id)"
                        [ariaLabel]="t('Refresh More Info', 'تحديث المعلومات الإضافية')"
                        [attr.title]="t('Refresh More Info', 'تحديث المعلومات الإضافية')"
                        (onClick)="refresh(visit)"
                      />
                    </div>
                  }
                  <ops-more-info-panel [info]="moreInfo(visit)" />
                </div>
              }
            }
          </article>
        }
      </section>
    }
  `,
  styles: `
    :host {
      display: block;
      container-type: inline-size;
    }
    .ops-current {
      border-inline-start: 3px solid var(--p-primary-color);
    }
  `,
})
export class TaskTypesComponent {
  protected readonly locale = inject(LocaleService);

  private readonly api = inject(OperationsApiService);
  private readonly destroyRef = inject(DestroyRef);

  readonly visits = input.required<TaskTypeVisit[]>();
  /** The field activity (root request); without it the panels show only what the instance response sent. */
  readonly rootInstanceId = input<string | null>(null);

  /** More Info re-read live per Task Type visit; a newer instance response replaces it. */
  private readonly live = signal<ReadonlyMap<string, TaskTypeMoreInfo>>(new Map());
  protected readonly refreshing = signal<ReadonlySet<string>>(new Set());
  protected readonly refreshFailed = signal<ReadonlyMap<string, 'hidden' | 'error'>>(new Map());

  /** Task Types whose More Info the reader opened or closed; current ones start open. */
  private readonly toggled = signal<ReadonlySet<string>>(new Set());
  private readonly current = computed(
    () =>
      new Set(
        this.visits()
          .filter((v) => v.activity.isCurrentTaskType)
          .map((v) => v.activity.id),
      ),
  );

  constructor() {
    effect(() => {
      this.visits();
      this.live.set(new Map());
      this.refreshFailed.set(new Map());
    });
  }

  /**
   * The visit's More Info: the live re-read when there is one, else what the instance response sent.
   * Once a re-read is refused, the older values are no longer shown.
   */
  protected moreInfo(visit: TaskTypeVisit): TaskTypeMoreInfo | null | undefined {
    if (this.refreshFailed().get(visit.activity.id) === 'hidden') return null;
    return this.live().get(visit.activity.id) ?? visit.activity.moreInfo;
  }

  /** Only the root request's own Task Types are read through the field activity. */
  protected canRefresh(visit: TaskTypeVisit): boolean {
    return (
      !!this.rootInstanceId() &&
      !visit.execution.parentInstanceId &&
      visit.activity.status !== 'Pending'
    );
  }

  /** Re-reads one Task Type's More Info live: `GET instances/{root}/task-types/{execution}/more-info`. */
  protected refresh(visit: TaskTypeVisit): void {
    const root = this.rootInstanceId();
    const id = visit.activity.id;
    if (!root || this.refreshing().has(id)) return;
    this.refreshing.update((set) => new Set(set).add(id));
    const done = () =>
      this.refreshing.update((set) => {
        const next = new Set(set);
        next.delete(id);
        return next;
      });
    this.api
      .taskTypeMoreInfo(root, id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (info) => {
          done();
          this.live.update((map) => new Map(map).set(id, info));
          this.refreshFailed.update((map) => {
            const next = new Map(map);
            next.delete(id);
            return next;
          });
        },
        error: (e: unknown) => {
          done();
          this.refreshFailed.update((map) => new Map(map).set(id, moreInfoLoadFailure(e)));
        },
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

  protected statusName(status: BusinessStatus | null | undefined): string {
    return (
      businessStatusName(status, this.locale.locale()) ?? this.t('Not configured', 'غير محددة')
    );
  }

  protected isOpen(activityId: string): boolean {
    return this.current().has(activityId) !== this.toggled().has(activityId);
  }

  protected toggle(activityId: string): void {
    this.toggled.update((set) => {
      const next = new Set(set);
      if (!next.delete(activityId)) next.add(activityId);
      return next;
    });
  }
}
