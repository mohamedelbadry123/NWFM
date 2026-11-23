import { Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AuthService } from '../core/auth/auth.service';
import { AuthStore } from '../core/auth/auth.store';
import { LocaleService } from '../core/i18n/locale.service';
import { ToastService } from '../core/notifications/toast.service';
import { ThemeService } from '../core/theme/theme.service';

interface NavItem {
  route: string;
  en: string;
  ar: string;
  icon: string;
}

/** Inline 24×24 outline paths, so the app needs no icon font. */
const ICONS: Record<string, string> = {
  dashboard: 'M3 13h8V3H3v10Zm10 8h8V11h-8v10ZM3 21h8v-6H3v6Zm10-18v6h8V3h-8Z',
  tasks: 'M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2',
};

@Component({
  selector: 'ops-shell',
  standalone: true,
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  template: `
    <div class="flex min-h-screen">
      <aside
        class="fixed inset-y-0 start-0 z-30 flex w-64 flex-col border-e border-slate-200 bg-white transition-transform dark:border-slate-800 dark:bg-slate-900 lg:static lg:translate-x-0"
        [class.-translate-x-full]="!menuOpen() && !locale.isRtl()"
        [class.translate-x-full]="!menuOpen() && locale.isRtl()"
      >
        <div
          class="flex h-16 items-center gap-3 border-b border-slate-200 px-5 dark:border-slate-800"
        >
          <span
            class="grid h-9 w-9 place-items-center rounded-xl bg-primary-600 text-sm font-bold text-white"
            >OPS</span
          >
          <div class="leading-tight">
            <p class="text-sm font-bold">NWFM</p>
            <p class="text-xs text-slate-500 dark:text-slate-400">
              {{ t('Operations', 'العمليات') }}
            </p>
          </div>
        </div>
        <nav class="flex-1 space-y-1 p-3">
          @for (item of nav; track item.route) {
            <a
              [routerLink]="item.route"
              routerLinkActive="bg-primary-50 text-primary-700 dark:bg-primary-900/40 dark:text-primary-100"
              class="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
              (click)="menuOpen.set(false)"
            >
              <svg
                viewBox="0 0 24 24"
                class="h-5 w-5"
                fill="none"
                stroke="currentColor"
                stroke-width="1.8"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path [attr.d]="icons[item.icon]" />
              </svg>
              {{ t(item.en, item.ar) }}
            </a>
          }
        </nav>
        <div class="border-t border-slate-200 p-3 dark:border-slate-800">
          <button
            type="button"
            class="w-full rounded-xl px-3 py-2.5 text-start text-sm font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
            (click)="logout()"
          >
            {{ t('Sign out', 'تسجيل الخروج') }}
          </button>
        </div>
      </aside>
      @if (menuOpen()) {
        <button
          type="button"
          class="fixed inset-0 z-20 bg-slate-900/40 lg:hidden"
          [attr.aria-label]="t('Close menu', 'إغلاق القائمة')"
          (click)="menuOpen.set(false)"
        ></button>
      }

      <div class="flex min-w-0 flex-1 flex-col">
        <header
          class="sticky top-0 z-10 flex h-16 items-center justify-between gap-3 border-b border-slate-200 bg-white/90 px-4 backdrop-blur dark:border-slate-800 dark:bg-slate-900/90 sm:px-6"
        >
          <button
            type="button"
            class="ops-btn ops-btn-ghost px-2.5 lg:hidden"
            [attr.aria-label]="t('Menu', 'القائمة')"
            (click)="menuOpen.set(true)"
          >
            ☰
          </button>
          <div class="ms-auto flex items-center gap-2">
            <button type="button" class="ops-btn ops-btn-ghost px-3" (click)="locale.toggle()">
              {{ locale.isRtl() ? 'EN' : 'ع' }}
            </button>
            <button
              type="button"
              class="ops-btn ops-btn-ghost px-3"
              [attr.aria-label]="t('Toggle theme', 'تبديل المظهر')"
              (click)="theme.toggle()"
            >
              {{ theme.isDark() ? '☀' : '☾' }}
            </button>
            <span
              class="flex items-center gap-2 rounded-full border border-slate-200 py-1 pe-3 ps-1 dark:border-slate-700"
            >
              <span
                class="grid h-7 w-7 place-items-center rounded-full bg-primary-100 text-xs font-bold text-primary-700 dark:bg-primary-900 dark:text-primary-100"
                >{{ initials() }}</span
              >
              <span class="max-w-40 truncate text-sm font-medium">{{ store.userName() }}</span>
            </span>
          </div>
        </header>
        <main class="mx-auto w-full max-w-7xl flex-1 p-4 sm:p-6">
          <router-outlet />
        </main>
      </div>
    </div>

    <div
      class="fixed bottom-4 end-4 z-50 flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2"
      aria-live="polite"
    >
      @for (item of toast.toasts(); track item.id) {
        <div
          role="status"
          class="flex items-start justify-between gap-3 rounded-xl px-4 py-3 text-sm text-white shadow-lg"
          [class.bg-emerald-600]="item.type === 'success'"
          [class.bg-red-600]="item.type === 'error'"
        >
          <span>{{ item.message }}</span>
          <button
            type="button"
            [attr.aria-label]="t('Close', 'إغلاق')"
            (click)="toast.dismiss(item.id)"
          >
            ×
          </button>
        </div>
      }
    </div>
  `,
})
export class ShellComponent {
  protected readonly store = inject(AuthStore);
  protected readonly locale = inject(LocaleService);
  protected readonly theme = inject(ThemeService);
  protected readonly toast = inject(ToastService);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  protected readonly icons = ICONS;
  protected readonly menuOpen = signal(false);
  protected readonly nav: NavItem[] = [
    { route: '/dashboard', en: 'Dashboard', ar: 'لوحة المعلومات', icon: 'dashboard' },
    { route: '/tasks', en: 'Tasks', ar: 'المهام', icon: 'tasks' },
  ];
  protected readonly initials = computed(() =>
    (this.store.userName() ?? '?')
      .split(/[\s@.]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]!.toUpperCase())
      .join(''),
  );

  protected t(en: string, ar: string): string {
    return this.locale.t(en, ar);
  }

  protected logout(): void {
    const refreshToken = this.store.refreshToken() ?? undefined;
    const done = () => {
      this.store.clearSession();
      this.router.navigate(['/login']);
    };
    this.auth.logout(refreshToken).subscribe({ next: done, error: done });
  }
}
