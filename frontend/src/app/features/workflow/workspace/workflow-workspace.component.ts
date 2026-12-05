import { Component, OnInit, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthStore } from '@core/auth/auth.store';
import { LocaleService } from '@core/i18n/locale.service';
import { WorkflowLibraryComponent } from './workflow-library.component';
import { WorkflowLocationComponent } from './workflow-location.component';
import {
  WorkflowWorkspaceService,
  WorkspaceSettings,
  WorkspaceWorkflow,
  WorkspaceInstance,
  hasRequiredLocation,
  hasRequiredClassification,
  scopeLocation,
  scopeContains,
} from './workflow-workspace.service';
import { OrgScopeSelectorComponent } from '@shared/components/org-scope/org-scope-selector.component';
import { OrgLocation, EMPTY_ORG_LOCATION } from '@shared/components/org-scope/org-scope.model';

@Component({
  selector: 'app-workflow-workspace',
  standalone: true,
  imports: [
    FormsModule,
    WorkflowLibraryComponent,
    RouterLink,
    DatePipe,
    WorkflowLocationComponent,
    OrgScopeSelectorComponent,
  ],
  template: ` <main class="p-5 sm:p-8 space-y-6 max-w-7xl mx-auto">
    <header class="flex items-center justify-between gap-4">
      <div>
        <h1 class="text-2xl font-semibold">
          {{ creating() ? t('Create workflow', 'إنشاء سير عمل') : title() }}
        </h1>
        <p class="text-sm opacity-70 mt-2">{{ subtitle() }}</p>
      </div>
      @if (mode() === 'workflows' && !creating()) {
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
    @if (mode() === 'start') {
      <form
        (ngSubmit)="start()"
        class="rounded-xl border p-6 space-y-5 max-w-2xl bg-white dark:bg-dark-800"
      >
        <label class="block"
          >{{ t('Published workflow', 'سير عمل منشور')
          }}<select
            class="wf-input"
            name="workflow"
            [(ngModel)]="workflowId"
            (ngModelChange)="selectWorkflow($event)"
            required
          >
            <option value="">{{ t('Select a workflow', 'اختر سير عمل') }}</option>
            @for (workflow of catalog(); track workflow.id) {
              <option [value]="workflow.id">
                {{ workflow.name }} · {{ t('Version', 'الإصدار') }} {{ workflow.versionNumber }}
              </option>
            }
          </select></label
        >
        @if (startScopes()) {
          <fieldset class="space-y-3">
            <legend class="font-medium">{{ t('Instance location', 'موقع النسخة') }}</legend>
            <app-org-scope-selector
              mode="single"
              [initialLocation]="startSeed"
              (locationChange)="startLocation = $event"
            />
            <p class="text-sm opacity-70">
              {{
                t(
                  'Choose one location within the scope supported by this workflow and its children.',
                  'اختر موقعاً واحداً ضمن النطاق المدعوم لسير العمل والمسارات الفرعية.'
                )
              }}
            </p>
            @if (startLocation.clusterCode && !validStart()) {
              <p role="alert" class="text-red-600">
                {{
                  t(
                    'This location is outside the supported scope. Select a more specific eligible location.',
                    'هذا الموقع خارج النطاق المدعوم. اختر موقعاً مؤهلاً أكثر تحديداً.'
                  )
                }}
              </p>
            }
          </fieldset>
        }
        <label class="block"
          >{{ t('Reference (optional)', 'المرجع (اختياري)')
          }}<input class="wf-input" name="reference" [(ngModel)]="reference" maxlength="200"
        /></label>
        @if (administrator()) {
          <label class="flex gap-2 items-center"
            ><input type="checkbox" name="demo" [(ngModel)]="isDemo" />{{
              t(
                'Demo instance — allow testing as demo users',
                'نسخة تجريبية — السماح بالتجربة كمستخدمين تجريبيين'
              )
            }}</label
          >
        }
        <button class="wf-btn-primary" [disabled]="busy() || !validStart()">
          {{ t('Start instance', 'بدء النسخة') }}
        </button>
        @if (!loading() && !catalog().length) {
          <p>
            {{
              t(
                'Publish a main workflow before starting an instance.',
                'انشر سير عمل رئيسي قبل بدء نسخة.'
              )
            }}
          </p>
        }
      </form>
    } @else {
      @if (mode() === 'workflows') {
        @if (!creating()) {
          <app-workflow-library />
        }
      } @else {
        <form (ngSubmit)="load()" class="flex gap-3">
          <input
            class="wf-input"
            name="search"
            [(ngModel)]="search"
            [attr.aria-label]="t('Search instances', 'البحث عن النسخ')"
            [placeholder]="t('Search by name or reference', 'البحث بالاسم أو المرجع')"
          />
          <button class="wf-btn-secondary">{{ t('Search', 'بحث') }}</button>
        </form>
        @if (loading()) {
          <p aria-live="polite">{{ t('Loading…', 'جارٍ التحميل…') }}</p>
        }
        <div class="overflow-x-auto rounded-xl border bg-white dark:bg-dark-800">
          <table class="w-full text-start">
            <thead>
              <tr class="border-b">
                <th class="p-4 text-start">{{ t('Workflow', 'سير العمل') }}</th>
                <th class="p-4 text-start">{{ t('Reference', 'المرجع') }}</th>
                <th class="p-4 text-start">{{ t('Status', 'الحالة') }}</th>
                <th class="p-4 text-start">{{ t('Started', 'تاريخ البدء') }}</th>
              </tr>
            </thead>
            <tbody>
              @for (instance of instances(); track instance.id) {
                <tr class="border-b last:border-0">
                  <td class="p-4">
                    <a
                      class="text-primary font-medium underline"
                      [routerLink]="['/admin/workflow/instances', instance.id]"
                      >{{ instance.name }}</a
                    >
                    @if (instance.isDemo) {
                      <span class="text-xs ms-2 rounded bg-amber-100 text-amber-900 px-2 py-1">{{
                        t('Demo', 'تجريبي')
                      }}</span>
                    }
                  </td>
                  <td class="p-4">{{ instance.reference || '—' }}</td>
                  <td class="p-4">{{ instance.status }}</td>
                  <td class="p-4">{{ instance.startedAt | date: 'medium' }}</td>
                </tr>
              }
            </tbody>
          </table>
          @if (!loading() && !instances().length) {
            <p class="p-5">{{ t('No instances found.', 'لا توجد نسخ.') }}</p>
          }
        </div>
      }
    }
  </main>`,
})
export class WorkflowWorkspaceComponent implements OnInit {
  private readonly api = inject(WorkflowWorkspaceService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly locale = inject(LocaleService);
  private readonly auth = inject(AuthStore);
  readonly mode = signal('workflows');
  readonly creating = signal(false);
  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly catalog = signal<WorkspaceWorkflow[]>([]);
  readonly instances = signal<WorkspaceInstance[]>([]);
  name = '';
  nameAr = '';
  search = '';
  settings: WorkspaceSettings = {
    kind: 'Main',
    schemaVersion: 2,
    designerVersion: 3,
    organizationScopes: [],
  };
  workflowId = '';
  reference = '';
  isDemo = false;
  startLocation: OrgLocation = { ...EMPTY_ORG_LOCATION };
  startSeed: OrgLocation = { ...EMPTY_ORG_LOCATION };
  private requestId = crypto.randomUUID();
  t(en: string, ar: string) {
    return this.locale.locale() === 'ar' ? ar : en;
  }
  administrator() {
    return this.auth.roles().includes('Administrator');
  }
  title() {
    return this.mode() === 'workflows'
      ? this.t('Workflows', 'مسارات العمل')
      : this.mode() === 'start'
        ? this.t('New instance', 'نسخة جديدة')
        : this.t('Instances', 'النسخ');
  }
  subtitle() {
    return this.mode() === 'workflows'
      ? this.t(
          'Design the activities, responsibilities and steps for your use case.',
          'صمم الأنشطة والمسؤوليات والخطوات لحالة الاستخدام.',
        )
      : this.mode() === 'start'
        ? this.t(
            'Start a published workflow and follow its activities.',
            'ابدأ سير عمل منشوراً وتابع أنشطته.',
          )
        : this.t(
            'Open an instance to work through its activities and child workflows.',
            'افتح نسخة لتنفيذ أنشطتها ومساراتها الفرعية.',
          );
  }
  ngOnInit() {
    this.route.data.subscribe((data) => {
      this.mode.set(data['workspaceView'] || 'workflows');
      this.creating.set(!!data['createWorkflow']);
      this.load();
    });
  }
  load() {
    this.loading.set(true);
    this.error.set('');
    const failure = (e: { error?: { message?: string } }) => {
      this.error.set(e.error?.message || this.t('Could not load this page.', 'تعذر تحميل الصفحة.'));
      this.loading.set(false);
    };
    if (this.mode() === 'workflows') this.loading.set(false);
    else if (this.mode() === 'start')
      this.api.catalog().subscribe({
        next: (r) => {
          this.catalog.set(r);
          this.loading.set(false);
        },
        error: failure,
      });
    else
      this.api.instances(this.search).subscribe({
        next: (r) => {
          this.instances.set(r);
          this.loading.set(false);
        },
        error: failure,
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
  startScopes() {
    return this.catalog().find((w) => w.id === this.workflowId)?.startScopes;
  }
  selectWorkflow(id: string) {
    this.workflowId = id;
    const scopes = this.startScopes();
    this.startLocation =
      scopes?.length === 1 ? scopeLocation(scopes[0]) : { ...EMPTY_ORG_LOCATION };
    this.startSeed = { ...this.startLocation };
    this.requestId = crypto.randomUUID();
  }
  validStart() {
    const scopes = this.startScopes();
    return (
      !!this.workflowId && (!scopes || scopes.some((s) => scopeContains(s, this.startLocation)))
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
  start() {
    if (!this.validStart() || this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    this.api
      .start(
        this.workflowId,
        this.requestId,
        this.reference,
        this.isDemo,
        this.startScopes() ? this.startLocation : undefined,
      )
      .subscribe({
        next: (r) => {
          this.busy.set(false);
          this.requestId = crypto.randomUUID();
          this.router.navigate(['/admin/workflow/instances', r.instanceId]);
        },
        error: (e) => {
          this.busy.set(false);
          this.error.set(e.error?.message || 'Could not start instance.');
        },
      });
  }
}
