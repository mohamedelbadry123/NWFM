import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/*
 * The management app's workflow UI kit (app-workflow-page-header, app-workflow-kpi-card), with the
 * same markup and classes. Labels arrive already localized, as everywhere in this app.
 */

/** Page header card: eyebrow, title, subtitle and an action slot. */
@Component({
  selector: 'ops-page-header',
  host: { class: 'block' },
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header
      class="relative overflow-hidden rounded-2xl border border-ink-200 bg-white dark:border-surface-600 dark:bg-surface-800"
    >
      <div
        class="pointer-events-none absolute inset-0 bg-linear-to-br from-primary/10 via-transparent to-transparent dark:from-primary/20"
      ></div>
      <div
        class="pointer-events-none absolute -end-8 -top-10 size-40 rounded-full bg-primary/10 blur-3xl dark:bg-primary/20"
      ></div>
      <div class="relative flex flex-wrap items-end justify-between gap-4 px-5 py-5 sm:px-6">
        <div class="min-w-0">
          @if (eyebrow()) {
            <p
              class="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.18em] text-primary-600 dark:text-primary-200"
            >
              {{ eyebrow() }}
            </p>
          }
          <h1
            class="text-2xl font-bold tracking-tight text-ink-900 dark:text-white sm:text-[1.65rem]"
          >
            {{ title() }}
          </h1>
          @if (subtitle()) {
            <p class="mt-1.5 max-w-2xl text-sm text-ink-500 dark:text-ink-300">{{ subtitle() }}</p>
          }
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <ng-content />
        </div>
      </div>
    </header>
  `,
})
export class OpsPageHeaderComponent {
  readonly title = input.required<string>();
  readonly subtitle = input('');
  readonly eyebrow = input('');
}

export type OpsKpiTone = 'default' | 'primary' | 'success' | 'warning' | 'danger';

/** KPI tile: label, value and hint, tinted by tone. */
@Component({
  selector: 'ops-kpi-card',
  host: { class: 'block' },
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div
      class="relative h-full overflow-hidden rounded-2xl border bg-white p-4 transition-colors dark:bg-surface-800"
      [class]="surfaceClass()"
    >
      <div
        class="pointer-events-none absolute inset-e-0 top-0 size-24 translate-x-1/4 -translate-y-1/4 rounded-full bg-primary/10 blur-2xl"
        [class.hidden]="tone() === 'default'"
      ></div>
      <p class="text-[11px] font-semibold uppercase tracking-widest text-ink-400">
        {{ label() }}
      </p>
      <p
        class="mt-2 text-2xl font-bold tracking-tight text-ink-900 dark:text-white"
        [class]="valueClass()"
      >
        {{ value() }}
      </p>
      @if (hint()) {
        <p class="mt-1 text-xs text-ink-500 dark:text-ink-300">{{ hint() }}</p>
      }
    </div>
  `,
})
export class OpsKpiCardComponent {
  readonly label = input.required<string>();
  readonly value = input<string | number>('—');
  readonly hint = input('');
  readonly tone = input<OpsKpiTone>('default');

  protected surfaceClass(): string {
    switch (this.tone()) {
      case 'primary':
        return 'border-primary/30';
      case 'success':
        return 'border-green-200 dark:border-green-800/40';
      case 'warning':
        return 'border-amber-200 dark:border-amber-800/40';
      case 'danger':
        return 'border-red-200 dark:border-red-800/40';
      default:
        return 'border-ink-200 dark:border-surface-600';
    }
  }

  protected valueClass(): string {
    switch (this.tone()) {
      case 'primary':
        return 'text-primary-600! dark:text-primary-200!';
      case 'success':
        return 'text-green-700! dark:text-green-300!';
      case 'warning':
        return 'text-amber-700! dark:text-amber-300!';
      case 'danger':
        return 'text-red-700! dark:text-red-300!';
      default:
        return '';
    }
  }
}
