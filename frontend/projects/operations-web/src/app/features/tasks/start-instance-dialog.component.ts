import {
  Component,
  OnInit,
  computed,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { PrimeTemplate } from 'primeng/api';
import { ButtonModule } from 'primeng/button';
import { DialogModule } from 'primeng/dialog';
import { MessageModule } from 'primeng/message';
import { Select } from 'primeng/select';
import { DynamicFormRendererComponent } from '@nwfm/shared/components/dynamic-form/dynamic-form-renderer.component';
import { OperationsApiService, apiErrorMessage } from '@ops/core/api/operations-api.service';
import { OperationsWorkflow, OrgLocation } from '@ops/core/api/operations.models';
import { LocaleService } from '@ops/core/i18n/locale.service';
import {
  InstanceDraft,
  InstanceFieldsComponent,
  draftFields,
  draftProblems,
  emptyDraft,
} from './instance-fields.component';
import { newRequestId } from './task-display';

/** The type key of workflows that declare no Field Activity Type (older designs). */
const NO_TYPE = '';

/**
 * Creates a field activity, laid out like the management app's "New task" dialog. The person first picks the
 * Activity type; each main workflow declares one, so the type picks the workflow — a second "Workflow" choice
 * appears only when several workflows share it. Then the request's details, its organization location and its
 * point on the map. Shown only to accounts holding the StartWorkflows permission, which the server also enforces.
 */
@Component({
  selector: 'ops-start-instance-dialog',
  standalone: true,
  imports: [
    FormsModule,
    PrimeTemplate,
    DialogModule,
    ButtonModule,
    MessageModule,
    Select,
    InstanceFieldsComponent,
    DynamicFormRendererComponent,
  ],
  template: `
    <p-dialog
      [visible]="true"
      (visibleChange)="!$event && closed.emit()"
      [header]="t('Create field activity', 'إنشاء نشاط ميداني')"
      [modal]="true"
      [maximizable]="true"
      [draggable]="true"
      [resizable]="false"
      [style]="{ width: '720px' }"
      [breakpoints]="{ '760px': '95vw' }"
    >
      <div class="flex flex-col gap-4">
        <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div class="flex flex-col gap-2">
            <label for="fa-activity-type" class="text-sm font-medium">
              {{ t('Activity type', 'نوع النشاط') }} <span class="text-red-500">*</span>
            </label>
            <p-select
              inputId="fa-activity-type"
              [options]="typeOptions()"
              optionLabel="label"
              optionValue="value"
              [filter]="typeOptions().length > 8"
              filterBy="label"
              [disabled]="busy()"
              [ngModel]="typeKey()"
              (ngModelChange)="chooseType($event)"
              [placeholder]="t('Select an activity type', 'اختر نوع النشاط')"
              appendTo="body"
              styleClass="w-full"
            />
          </div>
          @if (typeKey() !== null && workflowsOfType().length > 1) {
            <div class="flex flex-col gap-2">
              <label for="fa-workflow" class="text-sm font-medium">
                {{ t('Workflow', 'مسار العمل') }} <span class="text-red-500">*</span>
              </label>
              <p-select
                inputId="fa-workflow"
                [options]="workflowOptions()"
                optionLabel="label"
                optionValue="value"
                [disabled]="busy()"
                [ngModel]="workflowId()"
                (ngModelChange)="chooseWorkflow($event)"
                [placeholder]="t('Select a workflow', 'اختر مسار العمل')"
                appendTo="body"
                styleClass="w-full"
              />
            </div>
          }
        </div>

        @if (workflow(); as workflow) {
          <div
            class="flex flex-wrap items-center gap-3 rounded-xl border border-[var(--app-border)] bg-[var(--app-surface-alt)] px-4 py-3"
          >
            <i class="pi pi-sitemap text-[var(--p-primary-color)]"></i>
            <span class="font-semibold">{{ locale.name(workflow.name, workflow.nameAr) }}</span>
            <span class="app-badge app-badge--code">v{{ workflow.versionNumber }}</span>
            @if (workflow.startLocations.length) {
              <span class="ms-auto text-xs text-[var(--p-text-muted-color)]">
                {{ t('Allowed in', 'مسموح في') }}: {{ allowedText(workflow) }}
              </span>
            }
          </div>

          <ops-instance-fields [(value)]="draft" [locationSeed]="seed()" [disabled]="busy()" />

          @if (parametersDefinition(); as definition) {
            <section class="flex flex-col gap-2" data-testid="activity-parameters">
              <h3 class="text-sm font-semibold">
                {{ t('Activity parameters', 'معاملات النشاط') }}
              </h3>
              <app-dynamic-form-renderer [definition]="definition" [readOnly]="busy()" />
            </section>
          }
        } @else {
          <p class="text-sm text-[var(--p-text-muted-color)]">
            {{ t('Choose the activity type to continue.', 'اختر نوع النشاط للمتابعة.') }}
          </p>
        }

        @if (touched() && problems().length) {
          <p-message severity="warn" styleClass="w-full">
            <ul class="list-disc ps-4 text-sm">
              @for (problem of problems(); track problem) {
                <li>{{ problem }}</li>
              }
            </ul>
          </p-message>
        }
        @if (error()) {
          <p-message severity="error" [text]="error()" styleClass="w-full" />
        }
      </div>

      <ng-template pTemplate="footer">
        <p-button
          [label]="t('Cancel', 'إلغاء')"
          severity="secondary"
          [text]="true"
          [disabled]="busy()"
          (onClick)="closed.emit()"
        />
        <p-button
          [label]="t('Create', 'إنشاء')"
          icon="pi pi-check"
          [loading]="busy()"
          [disabled]="busy()"
          (onClick)="submit()"
        />
      </ng-template>
    </p-dialog>
  `,
})
export class StartInstanceDialogComponent implements OnInit {
  protected readonly locale = inject(LocaleService);
  private readonly api = inject(OperationsApiService);

  /** The workflows the account may start a field activity from. */
  readonly workflows = input.required<OperationsWorkflow[]>();
  /** Activity type names by code, for the choice list. */
  readonly activityTypeNames = input<Map<string, string>>(new Map());
  /** Each activity type's parameters schema by code: what is asked besides the common fields. */
  readonly activityTypeSchemas = input<Map<string, string | null>>(new Map());
  /** A workflow to start with (the grid's workflow filter), when it is one of \`workflows\`. */
  readonly preselectedWorkflowId = input<string | null>(null);
  readonly started = output<string>();
  readonly closed = output<void>();

  /** The chosen type: a Field Activity Type code, \`NO_TYPE\` for workflows without one, or null before a choice. */
  protected readonly typeKey = signal<string | null>(null);
  protected readonly workflowId = signal<string | null>(null);
  protected readonly draft = signal<InstanceDraft>(emptyDraft());
  /** A new object re-seeds the location picker; set when the chosen workflow starts in one place only. */
  protected readonly seed = signal<OrgLocation | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly touched = signal(false);
  /** One key per dialog: resubmitting after a lost response returns the instance already started. */
  private readonly requestId = newRequestId();

  protected readonly typeOptions = computed(() => {
    const names = this.activityTypeNames();
    const keys = [...new Set(this.workflows().map((w) => typeOf(w)))];
    return keys
      .map((key) => ({
        value: key,
        label:
          key === NO_TYPE
            ? this.t('Other (no activity type)', 'أخرى (بدون نوع نشاط)')
            : `${names.get(key) ?? key} (${key})`,
      }))
      .sort((a, b) =>
        a.value === NO_TYPE ? 1 : b.value === NO_TYPE ? -1 : a.label.localeCompare(b.label),
      );
  });

  protected readonly workflowsOfType = computed(() => {
    const key = this.typeKey();
    return key === null ? [] : this.workflows().filter((w) => typeOf(w) === key);
  });

  protected readonly workflowOptions = computed(() =>
    this.workflowsOfType().map((w) => ({
      label: this.locale.name(w.name, w.nameAr),
      value: w.id,
    })),
  );

  private readonly renderer = viewChild(DynamicFormRendererComponent);

  /** The chosen activity type's parameters as a form definition, or null when it asks for none. */
  protected readonly parametersDefinition = computed<Record<string, unknown> | null>(() => {
    const key = this.typeKey();
    const json = key ? this.activityTypeSchemas().get(key) : null;
    if (!json) return null;
    try {
      return JSON.parse(json) as Record<string, unknown>;
    } catch {
      return null;
    }
  });

  protected readonly workflow = computed(
    () => this.workflows().find((w) => w.id === this.workflowId()) ?? null,
  );

  ngOnInit(): void {
    const preselected = this.workflows().find((w) => w.id === this.preselectedWorkflowId());
    const only = this.typeOptions().length === 1 ? this.typeOptions()[0]!.value : null;
    if (preselected) {
      this.typeKey.set(typeOf(preselected));
      this.chooseWorkflow(preselected.id);
    } else if (only !== null) {
      this.chooseType(only);
    }
  }

  protected t(en: string, ar: string): string {
    return this.locale.t(en, ar);
  }

  protected chooseType(key: string | null): void {
    this.typeKey.set(key);
    const workflows = this.workflowsOfType();
    this.chooseWorkflow(workflows.length === 1 ? workflows[0]!.id : null);
  }

  protected chooseWorkflow(id: string | null): void {
    if (id === this.workflowId()) return;
    this.workflowId.set(id);
    // A workflow allowed in one place starts there; the picker shows it and narrower levels stay open.
    const places = this.workflow()?.startLocations ?? [];
    const place = places.length === 1 ? { ...places[0]!.location } : null;
    this.seed.set(place);
    this.draft.update((d) => ({ ...d, location: place ? { ...place } : { ...d.location } }));
  }

  protected allowedText(workflow: OperationsWorkflow): string {
    return workflow.startLocations
      .map((p) => `${this.locale.name(p.nameEn, p.nameAr)} (${p.code})`)
      .join(', ');
  }

  protected problems(): string[] {
    const workflow = this.workflow();
    if (this.typeKey() === null) return [this.t('Select the activity type.', 'اختر نوع النشاط.')];
    if (!workflow) return [this.t('Select the workflow.', 'اختر مسار العمل.')];
    const problems = draftProblems(this.draft(), this.locale.locale());
    if (!withinStartLocations(this.draft().location, workflow))
      problems.push(
        this.t(
          'Select a location inside one of the places this workflow may start in.',
          'اختر موقعاً ضمن أحد الأماكن المسموح بدء هذا المسار فيها.',
        ),
      );
    return problems;
  }

  protected submit(): void {
    this.touched.set(true);
    const workflow = this.workflow();
    if (this.busy() || !workflow || this.problems().length) return;
    // The server checks the answers again; this stops an obviously incomplete form before the round trip.
    const renderer = this.parametersDefinition() ? this.renderer() : null;
    if (renderer && !renderer.validate()) {
      this.error.set(
        this.t(
          `Complete the highlighted parameters (${renderer.invalidCount()} left).`,
          `أكمل المعاملات المحددة (المتبقي ${renderer.invalidCount()}).`,
        ),
      );
      return;
    }
    this.busy.set(true);
    this.error.set('');
    this.api
      .start(
        workflow.id,
        this.requestId,
        this.draft().location,
        {
          ...draftFields(this.draft()),
          departmentCode: null,
        },
        renderer ? renderer.payload() : null,
      )
      .subscribe({
        next: (id) => this.started.emit(id),
        error: (e) => {
          this.busy.set(false);
          this.error.set(
            apiErrorMessage(
              e,
              this.t('The field activity could not be created.', 'تعذر إنشاء النشاط الميداني.'),
            ),
          );
        },
      });
  }
}

function typeOf(workflow: OperationsWorkflow): string {
  return workflow.fieldActivityCode?.trim() || NO_TYPE;
}

/**
 * Whether the chosen location lies inside one of the workflow's start places: each named level of the
 * place must match. The server applies the same rule, and the caller's coverage, again.
 */
export function withinStartLocations(location: OrgLocation, workflow: OperationsWorkflow): boolean {
  if (!workflow.startLocations.length) return true;
  return workflow.startLocations.some(({ location: place }) =>
    (['clusterCode', 'cbuCode', 'branchCode', 'operationAreaCode'] as const).every(
      (level) => !place[level] || place[level]?.toLowerCase() === location[level]?.toLowerCase(),
    ),
  );
}
