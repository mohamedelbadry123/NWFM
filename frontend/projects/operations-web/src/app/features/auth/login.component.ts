import { NgClass } from '@angular/common';
import { Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { ButtonModule } from 'primeng/button';
import { InputText } from 'primeng/inputtext';
import { MessageModule } from 'primeng/message';
import { Password } from 'primeng/password';
import { apiErrorMessage } from '@ops/core/api/operations-api.service';
import { AuthService } from '@ops/core/auth/auth.service';
import { AuthStore } from '@ops/core/auth/auth.store';
import { LocaleService } from '@ops/core/i18n/locale.service';

/** The management app's split sign-in screen: the water hero on one side, the form on the other. */
@Component({
  selector: 'ops-login',
  standalone: true,
  imports: [ReactiveFormsModule, NgClass, InputText, Password, ButtonModule, MessageModule],
  styleUrl: './login.component.scss',
  template: `
    <div class="login-page">
      <section class="hero-pane animate-slide-in-start">
        <div class="hero-overlay"></div>
        <span class="droplet droplet-1"></span>
        <span class="droplet droplet-2"></span>
        <span class="droplet droplet-3"></span>
        <span class="droplet droplet-4"></span>

        <div class="hero-content">
          <h1 class="hero-title">
            {{ t('Field workflow, in one place', 'سير عمل الميدان في مكان واحد') }}
          </h1>
          <p class="hero-subtitle">
            {{
              t(
                'Work your tasks and follow every request through its workflow.',
                'أنجز مهامك وتابع كل طلب خلال مسار عمله.'
              )
            }}
          </p>
          <ul class="hero-points">
            <li><i class="pi pi-check-square"></i>{{ t('Tasks', 'المهام') }}</li>
            <li><i class="pi pi-inbox"></i>{{ t('Requests', 'الطلبات') }}</li>
            <li><i class="pi pi-sitemap"></i>{{ t('Workflow progress', 'تقدم سير العمل') }}</li>
          </ul>
        </div>

        <div class="waves">
          <svg class="wave wave-back" viewBox="0 0 1440 120" preserveAspectRatio="none">
            <path d="M0,64 C240,120 480,0 720,48 C960,96 1200,24 1440,64 L1440,120 L0,120 Z"></path>
          </svg>
          <svg class="wave wave-front" viewBox="0 0 1440 120" preserveAspectRatio="none">
            <path
              d="M0,80 C240,32 480,120 720,72 C960,24 1200,96 1440,56 L1440,120 L0,120 Z"
            ></path>
          </svg>
        </div>
      </section>

      <section class="form-pane animate-slide-in-end">
        <div class="form-topbar">
          <button
            type="button"
            class="lang-toggle"
            (click)="locale.toggle()"
            [attr.aria-label]="t('Language', 'اللغة')"
          >
            <i class="pi pi-globe"></i>
            <span>{{ locale.isRtl() ? 'English' : 'العربية' }}</span>
          </button>
        </div>

        <div class="form-wrapper">
          <div class="form-heading animate-fade-in-up">
            <span class="login-wordmark">NWFM</span>
            <h2>{{ t('Welcome back', 'مرحباً بعودتك') }}</h2>
            <p>
              {{
                t('Sign in to continue to NWFM Operations', 'سجّل الدخول للمتابعة إلى عمليات NWFM')
              }}
            </p>
          </div>

          @if (error()) {
            <p-message severity="error" [text]="error()" styleClass="mb-4 w-full" />
          }

          <form [formGroup]="form" (ngSubmit)="submit()" class="login-form">
            <div class="field animate-fade-in-up">
              <label for="userName">{{ t('Username', 'اسم المستخدم') }}</label>
              <input
                pInputText
                id="userName"
                formControlName="userName"
                [placeholder]="t('Enter your username', 'أدخل اسم المستخدم')"
                autocomplete="username"
                [ngClass]="{ 'ng-invalid ng-dirty': f.userName.invalid && f.userName.touched }"
              />
              @if (f.userName.invalid && f.userName.touched) {
                <small class="error">{{ t('Username is required.', 'اسم المستخدم مطلوب.') }}</small>
              }
            </div>

            <div class="field animate-fade-in-up">
              <label for="password">{{ t('Password', 'كلمة المرور') }}</label>
              <p-password
                inputId="password"
                formControlName="password"
                [feedback]="false"
                [toggleMask]="true"
                styleClass="w-full"
                [inputStyleClass]="'w-full'"
                autocomplete="current-password"
                [placeholder]="t('Enter your password', 'أدخل كلمة المرور')"
              />
              @if (f.password.invalid && f.password.touched) {
                <small class="error">{{ t('Password is required.', 'كلمة المرور مطلوبة.') }}</small>
              }
            </div>

            <button
              pButton
              type="submit"
              class="submit-btn animate-fade-in-up"
              [disabled]="busy()"
              [label]="
                busy() ? t('Signing in…', 'جارٍ تسجيل الدخول…') : t('Sign in', 'تسجيل الدخول')
              "
            ></button>
          </form>

          <p class="form-footer">
            {{ t('National Water Field Management', 'إدارة أعمال الميدان الوطنية') }}
          </p>
        </div>
      </section>
    </div>
  `,
})
export class LoginComponent {
  protected readonly locale = inject(LocaleService);
  private readonly fb = inject(FormBuilder);
  private readonly auth = inject(AuthService);
  private readonly store = inject(AuthStore);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  protected readonly busy = signal(false);
  protected readonly error = signal('');

  protected readonly form = this.fb.nonNullable.group({
    userName: ['', [Validators.required]],
    password: ['', [Validators.required]],
  });

  protected get f() {
    return this.form.controls;
  }

  protected t(en: string, ar: string): string {
    return this.locale.t(en, ar);
  }

  protected submit(): void {
    if (this.busy()) return;
    const userName = this.form.controls.userName.value.trim();
    const password = this.form.controls.password.value;
    if (!userName || !password) {
      this.form.markAllAsTouched();
      return;
    }
    this.busy.set(true);
    this.error.set('');
    this.auth.login(userName, password).subscribe({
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
