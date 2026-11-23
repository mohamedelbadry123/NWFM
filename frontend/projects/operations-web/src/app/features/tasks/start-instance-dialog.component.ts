import { Component, OnInit, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { OperationsApiService, apiErrorMessage } from '@ops/core/api/operations-api.service';
import { OperationsWorkflow } from '@ops/core/api/operations.models';
import { LocaleService } from '@ops/core/i18n/locale.service';
import { newRequestId } from './task-display';

/** Starts one instance of the selected workflow at one of the locations it may run in. */
@Component({
  selector: 'ops-start-instance-dialog',
  standalone: true,
  imports: [FormsModule],
  template: `
    <div
      class="fixed inset-0 z-40 grid place-items-center bg-slate-900/50 p-4"
      role="dialog"
      aria-modal="true"
      [attr.aria-label]="t('Start a new instance', 'بدء نسخة جديدة')"
    >
      <form class="ops-card w-full max-w-lg space-y-4 p-6" (ngSubmit)="submit()">
        <div>
          <h2 class="text-lg font-bold">{{ t('Start a new instance', 'بدء نسخة جديدة') }}</h2>
          <p class="text-sm text-slate-500 dark:text-slate-400">
            {{ locale.name(workflow().name, workflow().nameAr) }} · {{ t('Version', 'الإصدار') }}
            {{ workflow().versionNumber }}
          </p>
        </div>

        @if (workflow().startLocations.length > 0) {
          <label class="block">
            <span class="ops-label">{{ t('Location', 'الموقع') }}</span>
            <select class="ops-input" name="location" required [(ngModel)]="locationIndex">
              @if (workflow().startLocations.length > 1) {
                <option [ngValue]="-1" disabled>{{ t('Select a location', 'اختر موقعاً') }}</option>
              }
              @for (
                place of workflow().startLocations;
                track place.level + place.code;
                let i = $index
              ) {
                <option [ngValue]="i">
                  {{ locale.name(place.nameEn, place.nameAr) }} ({{ place.code }})
                </option>
              }
            </select>
          </label>
        }

        <label class="block">
          <span class="ops-label">{{ t('Reference (optional)', 'المرجع (اختياري)') }}</span>
          <input
            class="ops-input"
            name="reference"
            maxlength="200"
            [(ngModel)]="reference"
            [placeholder]="t('e.g. request or ticket number', 'مثال: رقم الطلب أو البلاغ')"
          />
        </label>

        @if (error()) {
          <p
            role="alert"
            class="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-900/40 dark:text-red-200"
          >
            {{ error() }}
          </p>
        }

        <div class="flex justify-end gap-2">
          <button
            type="button"
            class="ops-btn ops-btn-ghost"
            [disabled]="busy()"
            (click)="closed.emit()"
          >
            {{ t('Cancel', 'إلغاء') }}
          </button>
          <button type="submit" class="ops-btn ops-btn-primary" [disabled]="busy() || !canSubmit()">
            {{ busy() ? t('Starting…', 'جارٍ البدء…') : t('Start', 'بدء') }}
          </button>
        </div>
      </form>
    </div>
  `,
})
export class StartInstanceDialogComponent implements OnInit {
  protected readonly locale = inject(LocaleService);
  private readonly api = inject(OperationsApiService);

  readonly workflow = input.required<OperationsWorkflow>();
  readonly started = output<string>();
  readonly closed = output<void>();

  protected locationIndex = -1;
  protected reference = '';
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  /** One key per dialog: resubmitting after a lost response returns the instance already started. */
  private readonly requestId = newRequestId();

  ngOnInit(): void {
    if (this.workflow().startLocations.length === 1) this.locationIndex = 0;
  }

  protected t(en: string, ar: string): string {
    return this.locale.t(en, ar);
  }

  protected canSubmit(): boolean {
    return this.workflow().startLocations.length === 0 || this.locationIndex >= 0;
  }

  protected submit(): void {
    if (this.busy() || !this.canSubmit()) return;
    this.busy.set(true);
    this.error.set('');
    const place = this.workflow().startLocations[this.locationIndex];
    this.api
      .start(this.workflow().id, this.requestId, this.reference, place?.location ?? null)
      .subscribe({
        next: (id) => this.started.emit(id),
        error: (e) => {
          this.busy.set(false);
          this.error.set(
            apiErrorMessage(e, this.t('The instance could not be started.', 'تعذر بدء النسخة.')),
          );
        },
      });
  }
}
