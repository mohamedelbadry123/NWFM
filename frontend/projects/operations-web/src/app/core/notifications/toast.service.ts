import { Injectable, inject } from '@angular/core';
import { MessageService } from 'primeng/api';
import { LocaleService } from '../i18n/locale.service';

export type ToastSeverity = 'success' | 'error' | 'info' | 'warn';

const SUMMARY: Record<ToastSeverity, { en: string; ar: string }> = {
  success: { en: 'Done', ar: 'تم' },
  error: { en: 'Error', ar: 'خطأ' },
  info: { en: 'Note', ar: 'ملاحظة' },
  warn: { en: 'Warning', ar: 'تنبيه' },
};

/** The app's notifications, shown by the single PrimeNG `<p-toast>` in `app.component.ts`. */
@Injectable({ providedIn: 'root' })
export class ToastService {
  private readonly messages = inject(MessageService);
  private readonly locale = inject(LocaleService);

  success(message: string): void {
    this.show('success', message);
  }

  error(message: string): void {
    this.show('error', message);
  }

  info(message: string): void {
    this.show('info', message);
  }

  warn(message: string): void {
    this.show('warn', message);
  }

  private show(severity: ToastSeverity, detail: string): void {
    const summary = SUMMARY[severity];
    this.messages.add({
      severity,
      summary: this.locale.t(summary.en, summary.ar),
      detail,
      // Errors stay longer: they usually say what to do next.
      life: severity === 'error' ? 6000 : 4000,
    });
  }
}
