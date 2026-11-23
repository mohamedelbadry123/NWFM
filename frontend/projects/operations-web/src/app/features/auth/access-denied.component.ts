import { Component, inject } from '@angular/core';
import { Router } from '@angular/router';
import { AuthStore } from '@ops/core/auth/auth.store';
import { LocaleService } from '@ops/core/i18n/locale.service';

@Component({
  selector: 'ops-access-denied',
  standalone: true,
  template: `
    <div class="grid min-h-screen place-items-center p-4">
      <div class="ops-card max-w-md space-y-3 p-6 text-center">
        <h1 class="text-xl font-bold">
          {{ locale.t('No access to Operations', 'لا تملك صلاحية العمليات') }}
        </h1>
        <p class="text-sm text-slate-600 dark:text-slate-300">
          {{
            locale.t(
              'Your account needs the View instances or Claim tasks permission. Ask an administrator to grant it in the management application.',
              'يحتاج حسابك إلى صلاحية عرض النسخ أو استلام المهام. اطلب من المسؤول منحها من تطبيق الإدارة.'
            )
          }}
        </p>
        <button type="button" class="ops-btn ops-btn-primary" (click)="signOut()">
          {{ locale.t('Sign in with another account', 'الدخول بحساب آخر') }}
        </button>
      </div>
    </div>
  `,
})
export class AccessDeniedComponent {
  protected readonly locale = inject(LocaleService);
  private readonly store = inject(AuthStore);
  private readonly router = inject(Router);

  protected signOut(): void {
    this.store.clearSession();
    this.router.navigate(['/login']);
  }
}
