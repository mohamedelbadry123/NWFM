import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { ButtonModule } from 'primeng/button';
import { Tag } from 'primeng/tag';
import type { BusinessStatus, MoreInfoField } from '@ops/core/api/operations.models';
import { LocaleService } from '@ops/core/i18n/locale.service';
import { businessStatusName, statusSeverity, statusView, TagSeverity } from './task-display';
import { TaskTypeVisit, moreInfoPlaced, moreInfoText, orderedMoreInfoFields } from './task-types';

/**
 * The request's Task Types (main activities): each one's progress, business status, the steps
 * waiting inside it and its More Info. Nothing here is fixed: which Task Types, statuses, sections
 * and fields appear is whatever the published workflow sends in the instance response.
 */
@Component({
  selector: 'ops-task-types',
  standalone: true,
  imports: [DatePipe, ButtonModule, Tag],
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
                  @let info = activity.moreInfo;
                  @if (!info || info.state === 'Unavailable') {
                    <p class="text-sm text-[var(--p-text-muted-color)]">
                      {{
                        t(
                          'More Info is unavailable for this task type or your access level.',
                          'المعلومات الإضافية غير متاحة لنوع المهمة هذا أو لصلاحياتك.'
                        )
                      }}
                    </p>
                  } @else {
                    @for (section of info.sections; track section.id) {
                      <section class="mb-3 last:mb-0">
                        <h4 class="mb-1.5 text-sm font-semibold" dir="auto">
                          {{ locale.name(section.titleEn, section.titleAr) }}
                        </h4>
                        <dl class="ops-more-info" [class.ops-placed]="placed(section.fields)">
                          @for (field of ordered(section.fields); track field.id) {
                            <div
                              [style.--row]="field.placement?.row"
                              [style.--column]="field.placement?.column"
                              [style.--span]="field.placement?.span"
                              [attr.data-field]="field.id"
                            >
                              <dt>{{ locale.name(field.labelEn, field.labelAr) }}</dt>
                              <dd dir="auto" [class.ops-muted]="field.state !== 'Available'">
                                {{ text(field) }}
                              </dd>
                            </div>
                          }
                        </dl>
                      </section>
                    } @empty {
                      <p class="text-sm text-[var(--p-text-muted-color)]">
                        {{
                          t(
                            'No More Info fields are configured for this task type.',
                            'لم يتم إعداد حقول للمعلومات الإضافية لنوع المهمة هذا.'
                          )
                        }}
                      </p>
                    }
                  }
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
    .ops-more-info {
      display: grid;
      gap: 0.5rem 1.5rem;
      font-size: 0.875rem;
    }
    .ops-more-info > div {
      min-width: 0;
    }
    .ops-more-info dt {
      color: var(--p-text-muted-color);
    }
    .ops-more-info dd {
      font-weight: 500;
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }
    .ops-more-info dd.ops-muted {
      font-weight: 400;
      font-style: italic;
      color: var(--p-text-muted-color);
    }
    @container (min-width: 32rem) {
      .ops-more-info:not(.ops-placed) {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
    }
    @container (min-width: 36rem) {
      .ops-more-info.ops-placed {
        grid-template-columns: repeat(6, minmax(0, 1fr));
      }
      .ops-more-info.ops-placed > div {
        grid-row: var(--row);
        grid-column: var(--column) / span var(--span);
      }
    }
  `,
})
export class TaskTypesComponent {
  protected readonly locale = inject(LocaleService);

  readonly visits = input.required<TaskTypeVisit[]>();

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

  protected placed(fields: MoreInfoField[]): boolean {
    return moreInfoPlaced(fields);
  }

  protected ordered(fields: MoreInfoField[]): MoreInfoField[] {
    return orderedMoreInfoFields(fields);
  }

  protected text(field: MoreInfoField): string {
    return moreInfoText(field, this.locale.locale());
  }
}
