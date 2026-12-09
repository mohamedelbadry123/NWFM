import { Component, inject } from '@angular/core';
import { Router } from '@angular/router';
import { ButtonModule } from 'primeng/button';
import { AuthStore } from '@ops/core/auth/auth.store';
import { LocaleService } from '@ops/core/i18n/locale.service';

/** The management app's access-denied card, for an account without operations permissions. */
@Component({
  selector: 'ops-access-denied',
  standalone: true,
  imports: [ButtonModule],
  styleUrl: './access-denied.component.scss',
  template: `
    <div class="denied-page">
      <div class="denied-card">
        <span class="denied-icon"><i class="pi pi-lock"></i></span>
        <h1>{{ locale.t('No access to Operations', 'لا تملك صلاحية العمليات') }}</h1>
        <p class="denied-message">
          {{
            locale.t(
              'Your account needs the View instances or Claim tasks permission. Ask an administrator to grant it in the management application.',
              'يحتاج حسابك إلى صلاحية عرض النسخ أو استلام المهام. اطلب من المسؤول منحها من تطبيق الإدارة.'
            )
          }}
        </p>
        @if (store.userName(); as name) {
          <p class="denied-account">
            {{ locale.t('Signed in as', 'مسجل الدخول باسم') }}
            <strong>{{ name }}</strong>
          </p>
        }
        <p-button
          (onClick)="signOut()"
          [label]="locale.t('Sign in with another account', 'الدخول بحساب آخر')"
          icon="pi pi-sign-in"
          styleClass="w-full"
        />
      </div>
    </div>
  `,
})
export class AccessDeniedComponent {
  protected readonly locale = inject(LocaleService);
  protected readonly store = inject(AuthStore);
  private readonly router = inject(Router);

  protected signOut(): void {
    this.store.clearSession();
    this.router.navigate(['/login']);
  }
}
