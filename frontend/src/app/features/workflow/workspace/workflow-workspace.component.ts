import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { LocaleService } from '@core/i18n/locale.service';
import { WorkflowLibraryComponent } from './workflow-library.component';
import { WorkflowLocationComponent } from './workflow-location.component';
import {
  WorkflowWorkspaceService,
  WorkspaceSettings,
  hasRequiredLocation,
  hasRequiredClassification,
} from './workflow-workspace.service';

@Component({
  selector: 'app-workflow-workspace',
  standalone: true,
  imports: [FormsModule, WorkflowLibraryComponent, RouterLink, WorkflowLocationComponent],
  template: ` <main class="p-5 sm:p-8 space-y-6 max-w-7xl mx-auto">
    <header class="flex items-center justify-between gap-4">
      <div>
        <h1 class="text-2xl font-semibold">
          {{ creating() ? t('Create workflow', 'إنشاء سير عمل') : t('Workflows', 'مسارات العمل') }}
        </h1>
        <p class="text-sm opacity-70 mt-2">
          {{
            t(
              'Design the activities, responsibilities and steps for your use case.',
              'صمم الأنشطة والمسؤوليات والخطوات لحالة الاستخدام.'
            )
          }}
        </p>
      </div>
      @if (!creating()) {
        <button class="wf-btn-primary" [routerLink]="['/admin/workflow/definitions/new']">
          {{ t('Create workflow', 'إنشاء سير عمل') }}
        </button>
      }
    </header>
    @if (error()) {
      <p role="alert" class="rounded-xl border border-red-300 bg-red-50 text-red-800 p-4">
        {{ error() }}
      </p>
    }
    @if (creating()) {
      <form
        novalidate
        (ngSubmit)="create()"
        class="grid gap-5 rounded-xl border p-5 bg-white dark:bg-dark-800"
      >
        <a class="text-sm underline" routerLink="/admin/workflow/definitions">{{
          t('Back to workflows', 'العودة إلى مسارات العمل')
        }}</a>
        <h2 class="font-semibold">{{ t('1. Name', '١. الاسم') }}</h2>
        <div class="grid gap-4 sm:grid-cols-2">
          <label
            >{{ t('Workflow name', 'اسم سير العمل')
            }}<input
              class="wf-input"
              name="name"
              [(ngModel)]="name"
              required
              maxlength="200" /></label
          ><label
            >{{ t('Arabic name (optional)', 'الاسم بالعربية (اختياري)')
            }}<input class="wf-input" name="nameAr" [(ngModel)]="nameAr" maxlength="200"
          /></label>
        </div>
        @if (submitted() && !name.trim()) {
          <p class="text-red-600" role="alert">
            {{ t('Enter a workflow name.', 'أدخل اسم سير العمل.') }}
          </p>
        }
        <h2 class="font-semibold">
          {{ t('2. Activity and 3. Organization scope', '٢. النشاط و٣. النطاق التنظيمي') }}
        </h2>
        <app-workflow-location
          [activityFirst]="true"
          [settings]="settings"
          [mainOnly]="true"
          (settingsChange)="settings = $event"
          (scopePendingChange)="scopePending.set($event)"
        />
        @if (submitted() && scopePending()) {
          <p role="alert" class="text-red-600">
            {{
              t(
                'Add or cancel the organization scope entry in progress before creating the workflow.',
                'أضف إدخال النطاق التنظيمي الجاري أو ألغه قبل إنشاء سير العمل.'
              )
            }}
          </p>
        }
        @if (submitted() && !validCreate() && !scopePending()) {
          <p role="alert" class="text-red-600">
            {{
              t(
                'Choose an activity and at least one Cluster. CBU, Branch and Operation Area are optional.',
                'اختر نشاطاً وتجمعاً واحداً على الأقل. وحدة الأعمال والفرع ومنطقة التشغيل اختيارية.'
              )
            }}
          </p>
        }
        <div class="flex flex-wrap items-center gap-3">
          <button class="wf-btn-primary" [disabled]="busy()" [attr.aria-busy]="busy()">
            {{ t('Create and open designer', 'إنشاء وفتح المصمم') }}</button
          ><button
            class="wf-btn-secondary"
            type="button"
            [routerLink]="['/admin/workflow/definitions']"
          >
            {{ t('Cancel', 'إلغاء') }}
          </button>
        </div>
      </form>
    }
    @if (!creating()) {
      <app-workflow-library />
    }
  </main>`,
})
export class WorkflowWorkspaceComponent implements OnInit {
  private readonly api = inject(WorkflowWorkspaceService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly locale = inject(LocaleService);
  readonly creating = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  name = '';
  nameAr = '';
  settings: WorkspaceSettings = {
    kind: 'Main',
    schemaVersion: 2,
    designerVersion: 3,
    organizationScopes: [],
  };
  t(en: string, ar: string) {
    return this.locale.locale() === 'ar' ? ar : en;
  }
  ngOnInit() {
    this.route.data.subscribe((data) => {
      this.creating.set(!!data['createWorkflow']);
    });
  }
  /** An organization scope entry that was started but neither added nor cancelled; creating would silently drop it. */
  readonly scopePending = signal(false);
  validCreate() {
    return (
      !this.scopePending() &&
      !!this.name.trim() &&
      hasRequiredLocation(this.settings) &&
      hasRequiredClassification(this.settings)
    );
  }
  readonly submitted = signal(false);
  create() {
    this.submitted.set(true);
    if (!this.validCreate() || this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    this.api.create(this.name, this.nameAr, this.settings).subscribe({
      next: (r) => {
        this.busy.set(false);
        this.router.navigate(
          ['/admin/workflow/definitions', r.definitionId, 'versions', r.versionId, 'designer'],
          { queryParams: { editor: 'guided' } },
        );
      },
      error: (e) => {
        this.busy.set(false);
        this.error.set(e.error?.message || 'Could not create workflow.');
      },
    });
  }
}
