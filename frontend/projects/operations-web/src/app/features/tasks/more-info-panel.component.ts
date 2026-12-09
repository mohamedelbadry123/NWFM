import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import type { MoreInfoField, TaskTypeMoreInfo } from '@ops/core/api/operations.models';
import { LocaleService } from '@ops/core/i18n/locale.service';
import { moreInfoPlaced, moreInfoText, orderedMoreInfoFields } from './task-types';

/**
 * A Task Type's More Info: its sections and fields exactly as the published workflow laid them
 * out. Fields placed on the authored six-column grid keep their position; others flow in two
 * columns. Values come from the response, never from the client.
 */
@Component({
  selector: 'ops-more-info-panel',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let data = info();
    @if (!data || data.state === 'Unavailable') {
      <p class="text-sm text-[var(--p-text-muted-color)]">
        {{
          t(
            'More Info is unavailable for this task type or your access level.',
            'المعلومات الإضافية غير متاحة لنوع المهمة هذا أو لصلاحياتك.'
          )
        }}
      </p>
    } @else {
      @for (section of data.sections; track section.id) {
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
  `,
  styles: `
    :host {
      display: block;
      container-type: inline-size;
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
export class MoreInfoPanelComponent {
  protected readonly locale = inject(LocaleService);

  readonly info = input<TaskTypeMoreInfo | null | undefined>(null);

  protected t(en: string, ar: string): string {
    return this.locale.t(en, ar);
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
