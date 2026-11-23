import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { AuthService } from '@ops/core/auth/auth.service';
import { AuthStore } from '@ops/core/auth/auth.store';
import { LocaleService } from '@ops/core/i18n/locale.service';
import { apiErrorMessage } from '@ops/core/api/operations-api.service';

@Component({
  selector: 'ops-login',
  standalone: true,
  imports: [FormsModule],
  template: `
    <div
      class="grid min-h-screen place-items-center bg-gradient-to-br from-primary-50 via-white to-slate-100 p-4 dark:from-slate-950 dark:via-slate-900 dark:to-slate-950"
    >
      <div class="w-full max-w-md">
        <div class="mb-6 flex items-center justify-between">
          <div class="flex items-center gap-3">
            <span
              class="grid h-11 w-11 place-items-center rounded-2xl bg-primary-600 text-sm font-bold text-white"
              >OPS</span
            >
            <div>
              <p class="text-lg font-bold">NWFM {{ t('Operations', 'العمليات') }}</p>
              <p class="text-sm text-slate-500 dark:text-slate-400">
                {{ t('Work your tasks and follow every request.', 'أنجز مهامك وتابع كل طلب.') }}
              </p>
            </div>
          </div>
          <button type="button" class="ops-btn ops-btn-ghost px-3" (click)="locale.toggle()">
            {{ locale.isRtl() ? 'EN' : 'ع' }}
          </button>
        </div>

        <form class="ops-card space-y-4 p-6" (ngSubmit)="submit()">
          <h1 class="text-xl font-bold">{{ t('Sign in', 'تسجيل الدخول') }}</h1>
          <label class="block">
            <span class="ops-label">{{ t('User name', 'اسم المستخدم') }}</span>
            <input
              class="ops-input"
              name="userName"
              autocomplete="username"
              required
              [(ngModel)]="userName"
            />
          </label>
          <label class="block">
            <span class="ops-label">{{ t('Password', 'كلمة المرور') }}</span>
            <input
              class="ops-input"
              name="password"
              type="password"
              autocomplete="current-password"
              required
              [(ngModel)]="password"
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
          <button
            type="submit"
            class="ops-btn ops-btn-primary w-full"
            [disabled]="busy() || !userName.trim() || !password"
          >
            {{ busy() ? t('Signing in…', 'جارٍ تسجيل الدخول…') : t('Sign in', 'تسجيل الدخول') }}
          </button>
        </form>
      </div>
    </div>
  `,
})
export class LoginComponent {
  protected readonly locale = inject(LocaleService);
  private readonly auth = inject(AuthService);
  private readonly store = inject(AuthStore);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  protected userName = '';
  protected password = '';
  protected readonly busy = signal(false);
  protected readonly error = signal('');

  protected t(en: string, ar: string): string {
    return this.locale.t(en, ar);
  }

  protected submit(): void {
    if (this.busy() || !this.userName.trim() || !this.password) return;
    this.busy.set(true);
    this.error.set('');
    this.auth.login(this.userName.trim(), this.password).subscribe({
      next: (response) => {
        if (!response.isSuccess) {
          this.busy.set(false);
          this.error.set(
            response.error?.message || this.t('Sign-in failed.', 'تعذر تسجيل الدخول.'),
          );
          return;
        }
        this.store.setSession(response);
        const epoch = this.store.sessionEpoch();
        // The verified profile (user id) is loaded before navigating, as the management app does.
        this.auth.getProfile({ refresh: false }).subscribe({
          next: (profile) => {
            if (profile.isSuccess) this.store.updateProfile(profile.value, epoch);
            this.navigate();
          },
          error: () => this.navigate(),
        });
      },
      error: (e) => {
        this.busy.set(false);
        this.error.set(
          apiErrorMessage(
            e,
            this.t(
              'Sign-in failed. Check your details and try again.',
              'تعذر تسجيل الدخول. تحقق من بياناتك وحاول مرة أخرى.',
            ),
          ),
        );
      },
    });
  }

  private navigate(): void {
    const returnUrl = this.route.snapshot.queryParamMap.get('returnUrl');
    this.router.navigateByUrl(
      returnUrl?.startsWith('/') && !returnUrl.startsWith('//') ? returnUrl : '/dashboard',
    );
  }
}
