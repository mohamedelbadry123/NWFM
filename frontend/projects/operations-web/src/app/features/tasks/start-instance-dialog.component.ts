import { Component, OnInit, inject, input, output, signal } from '@angular/core';
import { PrimeTemplate } from 'primeng/api';
import { ButtonModule } from 'primeng/button';
import { DialogModule } from 'primeng/dialog';
import { MessageModule } from 'primeng/message';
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

/**
 * Starts one instance of the selected workflow, laid out like the management app's "New task"
 * dialog: the request's details, its organization location and its point on the map.
 */
@Component({
  selector: 'ops-start-instance-dialog',
  standalone: true,
  imports: [PrimeTemplate, DialogModule, ButtonModule, MessageModule, InstanceFieldsComponent],
  template: `
    <p-dialog
      [visible]="true"
      (visibleChange)="!$event && closed.emit()"
      [header]="t('Start a new instance', 'بدء نسخة جديدة')"
      [modal]="true"
      [maximizable]="true"
      [draggable]="true"
      [resizable]="false"
      [style]="{ width: '720px' }"
      [breakpoints]="{ '760px': '95vw' }"
    >
      <div class="flex flex-col gap-4">
        <div
          class="flex flex-wrap items-center gap-3 rounded-xl border border-[var(--app-border)] bg-[var(--app-surface-alt)] px-4 py-3"
        >
          <i class="pi pi-sitemap text-[var(--p-primary-color)]"></i>
          <span class="font-semibold">{{ locale.name(workflow().name, workflow().nameAr) }}</span>
          <span class="app-badge app-badge--code">v{{ workflow().versionNumber }}</span>
          @if (workflow().startLocations.length) {
            <span class="ms-auto text-xs text-[var(--p-text-muted-color)]">
              {{ t('Allowed in', 'مسموح في') }}: {{ allowedText() }}
            </span>
          }
        </div>

        <ops-instance-fields [(value)]="draft" [locationSeed]="seed" [disabled]="busy()" />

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
          [label]="t('Start', 'بدء')"
          icon="pi pi-play"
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

  readonly workflow = input.required<OperationsWorkflow>();
  readonly started = output<string>();
  readonly closed = output<void>();

  protected readonly draft = signal<InstanceDraft>(emptyDraft());
  protected seed: OrgLocation | null = null;
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly touched = signal(false);
  /** One key per dialog: resubmitting after a lost response returns the instance already started. */
  private readonly requestId = newRequestId();

  ngOnInit(): void {
    // A workflow allowed in one place starts there; the picker shows it and narrower levels stay open.
    const places = this.workflow().startLocations;
    if (places.length === 1) {
      this.seed = { ...places[0]!.location };
      this.draft.update((d) => ({ ...d, location: { ...places[0]!.location } }));
    }
  }

  protected t(en: string, ar: string): string {
    return this.locale.t(en, ar);
  }

  protected allowedText(): string {
    return this.workflow()
      .startLocations.map((p) => `${this.locale.name(p.nameEn, p.nameAr)} (${p.code})`)
      .join(', ');
  }

  protected problems(): string[] {
    const problems = draftProblems(this.draft(), this.locale.locale());
    if (!withinStartLocations(this.draft().location, this.workflow()))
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
    if (this.busy() || this.problems().length) return;
    this.busy.set(true);
    this.error.set('');
    this.api
      .start(this.workflow().id, this.requestId, this.draft().location, draftFields(this.draft()))
      .subscribe({
        next: (id) => this.started.emit(id),
        error: (e) => {
          this.busy.set(false);
          this.error.set(
            apiErrorMessage(e, this.t('The instance could not be started.', 'تعذر بدء النسخة.')),
          );
        },
      });
  }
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
