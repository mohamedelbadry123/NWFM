import { Injectable, computed, signal } from '@angular/core';

const THEME_STORAGE_KEY = 'nwfm_ops_theme';

@Injectable({ providedIn: 'root' })
export class ThemeService {
  private readonly _isDark = signal(false);

  readonly isDark = this._isDark.asReadonly();
  readonly mode = computed(() => (this._isDark() ? 'dark' : 'light'));

  constructor() {
    let dark = false;
    try {
      dark = localStorage.getItem(THEME_STORAGE_KEY) === 'dark';
    } catch {
      /* default to light */
    }
    this.apply(dark);
  }

  toggle(): void {
    this.apply(!this._isDark());
  }

  private apply(dark: boolean): void {
    this._isDark.set(dark);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, dark ? 'dark' : 'light');
    } catch {
      /* storage unavailable */
    }
    document.documentElement.classList.toggle('dark', dark);
    // The --app-* surface tokens shared with the management app switch on this attribute.
    if (dark) document.documentElement.setAttribute('data-theme', 'dark');
    else document.documentElement.removeAttribute('data-theme');
  }
}
