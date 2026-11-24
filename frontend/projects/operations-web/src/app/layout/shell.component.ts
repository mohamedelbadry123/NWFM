import { Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { MenuItem } from 'primeng/api';
import { Menu } from 'primeng/menu';
import { AuthService } from '../core/auth/auth.service';
import { AuthStore } from '../core/auth/auth.store';
import { LocaleService } from '../core/i18n/locale.service';
import { PageHeaderService } from '../core/layout/page-header.service';
import { ToastService } from '../core/notifications/toast.service';
import { ThemeService } from '../core/theme/theme.service';

interface NavItem {
  readonly route: string;
  readonly en: string;
  readonly ar: string;
  readonly icon: string;
}

/** The management app's dashboard layout: collapsible sidebar, top bar with the page title. */
@Component({
  selector: 'ops-shell',
  standalone: true,
  imports: [RouterOutlet, RouterLink, RouterLinkActive, Menu],
  styleUrl: './shell.component.scss',
  template: `
    <div class="layout" [class.sidebar-collapsed]="!sidebarOpen()">
      <aside class="sidebar">
        <div class="sidebar-brand">
          <span class="brand-mark">NWFM</span>
          @if (sidebarOpen()) {
            <span class="brand-text">{{ t('Operations', 'العمليات') }}</span>
          }
        </div>

        <nav class="sidebar-nav">
          @for (item of nav; track item.route) {
            <a
              class="nav-item"
              [routerLink]="item.route"
              routerLinkActive="active"
              [attr.title]="t(item.en, item.ar)"
            >
              <i [class]="item.icon"></i>
              @if (sidebarOpen()) {
                <span>{{ t(item.en, item.ar) }}</span>
              }
            </a>
          }
        </nav>

        <div class="sidebar-footer">
          <button
            type="button"
            class="nav-item w-full"
            (click)="logout()"
            [attr.title]="t('Sign out', 'تسجيل الخروج')"
          >
            <i class="pi pi-sign-out"></i>
            @if (sidebarOpen()) {
              <span>{{ t('Sign out', 'تسجيل الخروج') }}</span>
            }
          </button>
        </div>
      </aside>

      <div class="main">
        <header class="topbar">
          <div class="topbar-start">
            <button
              type="button"
              class="icon-btn"
              (click)="sidebarOpen.set(!sidebarOpen())"
              [attr.aria-label]="t('Menu', 'القائمة')"
            >
              <i class="pi pi-bars"></i>
            </button>
            <div class="page-heading">
              <h1 class="page-title">{{ pageHeader.title() || 'NWFM' }}</h1>
              @if (pageHeader.subtitle()) {
                <p class="page-subtitle">{{ pageHeader.subtitle() }}</p>
              }
            </div>
          </div>

          <div class="topbar-end">
            <button
              type="button"
              class="icon-btn"
              (click)="locale.toggle()"
              [attr.aria-label]="t('Language', 'اللغة')"
            >
              <i class="pi pi-globe"></i>
              <span class="lang-code">{{ locale.isRtl() ? 'EN' : 'ع' }}</span>
            </button>

            <button
              type="button"
              class="icon-btn"
              (click)="theme.toggle()"
              [attr.aria-label]="t('Toggle theme', 'تبديل المظهر')"
            >
              <i class="pi" [class.pi-moon]="!theme.isDark()" [class.pi-sun]="theme.isDark()"></i>
            </button>

            <button type="button" class="user-chip" (click)="menu.toggle($event)">
              <span class="avatar">{{ initials() }}</span>
              <span class="user-name">{{ store.userName() }}</span>
              <i class="pi pi-angle-down"></i>
            </button>
            <p-menu #menu [model]="userMenu()" [popup]="true" appendTo="body" />
          </div>
        </header>

        <main class="content">
          <router-outlet />
        </main>
      </div>
    </div>

    <div class="toasts" aria-live="polite">
      @for (item of toast.toasts(); track item.id) {
        <div role="status" class="toast" [class.error]="item.type === 'error'">
          {{ item.message }}
          <button
            type="button"
            (click)="toast.dismiss(item.id)"
            [attr.aria-label]="t('Close', 'إغلاق')"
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
  protected readonly pageHeader = inject(PageHeaderService);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  protected readonly sidebarOpen = signal(true);
  protected readonly nav: readonly NavItem[] = [
    { route: '/dashboard', en: 'Dashboard', ar: 'لوحة المعلومات', icon: 'pi pi-th-large' },
    { route: '/tasks', en: 'Tasks', ar: 'المهام', icon: 'pi pi-check-square' },
  ];

  protected readonly userMenu = computed<MenuItem[]>(() => [
    {
      label: this.store.userName() ?? this.t('User', 'المستخدم'),
      items: [
        {
          label: this.t('Sign out', 'تسجيل الخروج'),
          icon: 'pi pi-sign-out',
          command: () => this.logout(),
        },
      ],
    },
  ]);

  protected readonly initials = computed(() =>
    (this.store.userName() ?? 'U').slice(0, 2).toUpperCase(),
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
