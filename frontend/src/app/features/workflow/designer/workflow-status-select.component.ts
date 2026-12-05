import { Component, computed, inject, input, output, signal } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { catchError, map, of, startWith, switchMap } from 'rxjs';
import { LocaleService } from '@core/i18n/locale.service';
import { LookupsService } from '@core/lookups/lookups.service';

type StatusCategory = 'ActivityStatus' | 'TaskTypeStatus' | 'StepStatus';

@Component({
  selector: 'app-workflow-status-select',
  imports: [FormsModule],
  template: `
    <label>
      {{ label() || labels[category()][locale.isRtl() ? 1 : 0] }}
      <select
        class="wf-input"
        [disabled]="readonly() || options()?.state !== 'ready'"
        [ngModel]="value() || ''"
        [ngModelOptions]="{ standalone: true }"
        (ngModelChange)="valueChange.emit($event || undefined)"
      >
        <option value="">{{ emptyLabel() || (locale.isRtl() ? 'بدون حالة' : 'No status') }}</option>
        @if (savedValueUnavailable()) {
          <option [value]="value()" disabled>{{ value() }}</option>
        }
        @for (option of options()?.items; track option.code) {
          <option [value]="option.code">
            {{ locale.isRtl() ? option.nameAr : option.nameEn }}
          </option>
        }
      </select>
    </label>
    @if (options()?.state === 'failed') {
      <button type="button" (click)="retry.update(increment)">
        {{ locale.isRtl() ? 'إعادة تحميل الحالات' : 'Retry loading statuses' }}
      </button>
    }
  `,
})
export class WorkflowStatusSelectComponent {
  readonly label = input<string>();
  readonly emptyLabel = input<string>();
  readonly category = input<StatusCategory>('ActivityStatus');
  readonly value = input<string>();
  readonly readonly = input(false);
  readonly valueChange = output<string | undefined>();
  protected readonly locale = inject(LocaleService);
  protected readonly labels = {
    ActivityStatus: ['Activity status', 'حالة النشاط'],
    TaskTypeStatus: ['Task Type status', 'حالة نوع المهمة'],
    StepStatus: ['Step status', 'حالة الخطوة'],
  };
  private readonly lookups = inject(LookupsService);
  protected readonly retry = signal(0);
  protected readonly increment = (n: number) => n + 1;
  protected readonly options = toSignal(
    toObservable(computed(() => ({ category: this.category(), retry: this.retry() }))).pipe(
      switchMap(({ category }) =>
        this.lookups.listAll(category, { isActive: true }).pipe(
          map((items) => ({ state: 'ready', items })),
          catchError(() => of({ state: 'failed', items: [] })),
          startWith({ state: 'loading', items: [] }),
        ),
      ),
    ),
  );
  protected readonly savedValueUnavailable = computed(
    () => !!this.value() && !this.options()?.items.some((item) => item.code === this.value()),
  );
}
