import { Injectable, computed, inject, signal } from '@angular/core';
import { LocaleService as SharedLocaleService } from '@nwfm/core/i18n/locale.service';

export type Locale = 'en' | 'ar';

const LOCALE_KEY = 'nwfm_ops_locale';

function stored(): Locale {
  try {
    return localStorage.getItem(LOCALE_KEY) === 'ar' ? 'ar' : 'en';
  } catch {
    return 'en';
  }
}

/**
 * English/Arabic with right-to-left layout. Text is written in place as `t(english, arabic)`, the
 * convention the workflow workspace already uses, so each label carries both languages together.
 */
@Injectable({ providedIn: 'root' })
export class LocaleService {
  /** The management app's locale, which the shared form, map and org components read. */
  private readonly shared = inject(SharedLocaleService);
  private readonly _locale = signal<Locale>(stored());

  readonly locale = this._locale.asReadonly();
  readonly isRtl = computed(() => this._locale() === 'ar');

  constructor() {
    this.apply(this._locale());
  }

  t(en: string, ar: string): string {
    return this._locale() === 'ar' ? ar : en;
  }

  /** The localized of two optional names, falling back to whichever exists. */
  name(en: string | null | undefined, ar: string | null | undefined): string {
    return (this._locale() === 'ar' ? ar || en : en || ar) || '—';
  }

  toggle(): void {
    this.apply(this._locale() === 'ar' ? 'en' : 'ar');
  }

  private apply(lang: Locale): void {
    this._locale.set(lang);
    this.shared.setLocale(lang);
    try {
      localStorage.setItem(LOCALE_KEY, lang);
    } catch {
      /* storage unavailable: the choice lasts for this page only */
    }
    document.documentElement.setAttribute('lang', lang);
    document.documentElement.setAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
  }
}
