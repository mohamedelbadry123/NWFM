import { Component, effect, inject, input, model, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { PrimeTemplate } from 'primeng/api';
import { ButtonModule } from 'primeng/button';
import { DialogModule } from 'primeng/dialog';
import { MessageModule } from 'primeng/message';
import { Textarea } from 'primeng/textarea';
import { OperationsApiService, apiErrorMessage } from '@ops/core/api/operations-api.service';
import { LocaleService } from '@ops/core/i18n/locale.service';
import { newRequestId } from './task-display';

/** Cancels a request and its running sub-workflows, with the reason recorded in its history. */
@Component({
  selector: 'ops-cancel-instance-dialog',
  standalone: true,
  imports: [FormsModule, PrimeTemplate, DialogModule, ButtonModule, MessageModule, Textarea],
  template: `
    <p-dialog
      [visible]="visible()"
      (visibleChange)="visible.set($event)"
      [header]="t('Cancel request', 'إلغاء الطلب') + (reference() ? ' ' + reference() : '')"
      [modal]="true"
      appendTo="body"
      [draggable]="true"
      [resizable]="false"
      [style]="{ width: '520px' }"
      [breakpoints]="{ '560px': '95vw' }"
    >
      <div class="flex flex-col gap-3">
        <p-message
          severity="warn"
          styleClass="w-full"
          [text]="
            t(
              'Every open task of this request and its sub-workflows will be cancelled. This cannot be undone.',
              'سيتم إلغاء جميع المهام المفتوحة لهذا الطلب ومساراته الفرعية. لا يمكن التراجع عن ذلك.'
            )
          "
        />
        <label for="cancel-reason" class="text-sm font-medium">
          {{ t('Reason', 'السبب') }} <span class="text-red-500">*</span>
        </label>
        <textarea
          pTextarea
          id="cancel-reason"
          rows="3"
          maxlength="1000"
          class="w-full"
          [(ngModel)]="reason"
          [disabled]="busy()"
        ></textarea>
        @if (error()) {
          <p-message severity="error" [text]="error()" styleClass="w-full" />
        }
      </div>
      <ng-template pTemplate="footer">
        <p-button
          [label]="t('Keep request', 'إبقاء الطلب')"
          severity="secondary"
          [text]="true"
          [disabled]="busy()"
          (onClick)="visible.set(false)"
        />
        <p-button
          [label]="t('Cancel request', 'إلغاء الطلب')"
          icon="pi pi-ban"
          severity="danger"
          [loading]="busy()"
          [disabled]="busy() || !reason.trim()"
          (onClick)="confirm()"
        />
      </ng-template>
    </p-dialog>
  `,
})
export class CancelInstanceDialogComponent {
  protected readonly locale = inject(LocaleService);
  private readonly api = inject(OperationsApiService);

  readonly visible = model.required<boolean>();
  readonly instanceId = input<string | null>(null);
  readonly reference = input<string | null>(null);
  readonly cancelled = output<void>();

  protected reason = '';
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  private requestId = newRequestId();

  constructor() {
    effect(() => {
      if (this.visible()) {
        this.reason = '';
        this.error.set('');
        this.requestId = newRequestId();
      }
    });
  }

  protected t(en: string, ar: string): string {
    return this.locale.t(en, ar);
  }

  protected confirm(): void {
    const id = this.instanceId();
    if (!id || this.busy() || !this.reason.trim()) return;
    this.busy.set(true);
    this.error.set('');
    this.api.cancel(id, this.requestId, this.reason).subscribe({
      next: () => {
        this.busy.set(false);
        this.visible.set(false);
        this.cancelled.emit();
      },
      error: (e) => {
        this.busy.set(false);
        this.error.set(
          apiErrorMessage(e, this.t('The request could not be cancelled.', 'تعذر إلغاء الطلب.')),
        );
      },
    });
  }
}
