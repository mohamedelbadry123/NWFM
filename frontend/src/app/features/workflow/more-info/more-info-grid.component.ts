import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { MoreInfoPlacement } from './more-info.models';

export interface MoreInfoDisplayField {
  id: string;
  label: string;
  text: string;
  placement?: MoreInfoPlacement | null;
}

@Component({
  selector: 'app-more-info-grid',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <dl
      [class.authored]="placed()"
      [class.narrow]="narrow()"
      [attr.dir]="placed() ? 'ltr' : direction()"
    >
      @for (field of ordered(); track field.id) {
        <div
          [style.--row]="field.placement?.row"
          [style.--column]="field.placement?.column"
          [style.--span]="field.placement?.span"
          [attr.dir]="direction()"
          [attr.data-widget]="field.id"
        >
          <dt>{{ field.label }}</dt>
          <dd dir="auto">{{ field.text }}</dd>
        </div>
      }
    </dl>
  `,
  styles: [
    `
      :host {
        display: block;
        container-type: inline-size;
      }
      dl {
        display: grid;
        gap: 0.75rem;
      }
      dt {
        color: var(--ds-text-2);
        font-size: 0.875rem;
      }
      dd {
        white-space: pre-wrap;
        overflow-wrap: anywhere;
      }
      dl > div {
        min-width: 0;
        text-align: start;
      }
      @media (min-width: 640px) {
        dl:not(.authored):not(.narrow) {
          grid-template-columns: repeat(2, minmax(0, 1fr));
        }
      }
      @container (min-width:36rem) {
        dl.authored {
          grid-template-columns: repeat(6, minmax(0, 1fr));
        }
        dl.authored > div {
          grid-row: var(--row);
          grid-column: var(--column) / span var(--span);
        }
      }
    `,
  ],
})
export class MoreInfoGridComponent {
  readonly fields = input.required<MoreInfoDisplayField[]>();
  readonly narrow = input(false);
  readonly direction = input<'rtl' | 'ltr'>('ltr');
  protected readonly placed = computed(
    () => this.fields().length > 0 && this.fields().every((f) => !!f.placement),
  );
  protected readonly ordered = computed(() =>
    this.placed()
      ? [...this.fields()].sort(
          (a, b) =>
            a.placement!.row - b.placement!.row || a.placement!.column - b.placement!.column,
        )
      : this.fields(),
  );
}
