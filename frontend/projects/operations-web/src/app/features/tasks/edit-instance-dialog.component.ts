import { Component, effect, inject, input, model, output, signal, untracked } from '@angular/core';
import { PrimeTemplate } from 'primeng/api';
import { ButtonModule } from 'primeng/button';
import { DialogModule } from 'primeng/dialog';
import { MessageModule } from 'primeng/message';
import { ProgressSpinner } from 'primeng/progressspinner';
import { OperationsApiService, apiErrorMessage } from '@ops/core/api/operations-api.service';
import { OperationsMainData, OrgLocation } from '@ops/core/api/operations.models';
import { LocaleService } from '@ops/core/i18n/locale.service';
import {
  InstanceDraft,
  InstanceFieldsComponent,
  draftFields,
  draftProblems,
  emptyDraft,
} from './instance-fields.component';
import { newRequestId } from './task-display';

/** The draft a request's saved main data opens with. */
export function draftOf(main: OperationsMainData): InstanceDraft {
  return {
    reference: main.reference ?? '',
    location: { ...main.location },
    departmentCode: main.departmentCode,
    priority: main.priority,
    dueAt: main.dueAt ? new Date(main.dueAt) : null,
    notes: main.notes ?? '',
    point:
      main.latitude != null && main.longitude != null
        ? { lat: main.latitude, lng: main.longitude, address: main.address }
        : null,
  };
}

/** Edits a request's main data, like the management app's "Edit task" dialog. */
@Component({
  selector: 'ops-edit-instance-dialog',
  standalone: true,
  imports: [
    PrimeTemplate,
    DialogModule,
    ButtonModule,
    MessageModule,
    ProgressSpinner,
    InstanceFieldsComponent,
  ],
  template: `
    <p-dialog
      [visible]="visible()"
      (visibleChange)="visible.set($event)"
      [header]="
        t('Edit request', 'تعديل الطلب') + (main()?.reference ? ' ' + main()!.reference : '')
      "
      [modal]="true"
      appendTo="body"
      [maximizable]="true"
      [draggable]="true"
      [resizable]="false"
      [style]="{ width: '720px' }"
      [breakpoints]="{ '760px': '95vw' }"
    >
      @if (loading()) {
        <div class="flex justify-center p-10">
          <p-progress-spinner strokeWidth="4" [style]="{ width: '48px', height: '48px' }" />
        </div>
      } @else if (loadError()) {
        <p-message severity="error" [text]="loadError()" styleClass="w-full" />
      } @else {
        <div class="flex flex-col gap-4">
          <ops-instance-fields
            [(value)]="draft"
            [locationSeed]="seed"
            [disabled]="busy()"
            [locationLocked]="locked()"
          />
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
      }

      <ng-template pTemplate="footer">
        <p-button
          [label]="t('Cancel', 'إلغاء')"
          severity="secondary"
          [text]="true"
          [disabled]="busy()"
          (onClick)="visible.set(false)"
        />
        <p-button
          [label]="t('Save', 'حفظ')"
          icon="pi pi-check"
          [loading]="busy()"
          [disabled]="busy() || loading() || !!loadError() || !main()?.editable"
          (onClick)="save()"
        />
      </ng-template>
    </p-dialog>
  `,
})
export class EditInstanceDialogComponent {
  protected readonly locale = inject(LocaleService);
  private readonly api = inject(OperationsApiService);

  readonly visible = model.required<boolean>();
  readonly instanceId = input<string | null>(null);
  readonly saved = output<void>();

  protected readonly main = signal<OperationsMainData | null>(null);
  protected readonly draft = signal<InstanceDraft>(emptyDraft());
  protected seed: OrgLocation | null = null;
  protected readonly loading = signal(false);
  protected readonly loadError = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly touched = signal(false);
  private requestId = newRequestId();

  constructor() {
    effect(() => {
      const id = this.instanceId();
      if (!this.visible() || !id) return;
      untracked(() => this.load(id));
    });
  }

  protected t(en: string, ar: string): string {
    return this.locale.t(en, ar);
  }

  protected locked(): string | null {
    return this.main()?.editable === false
      ? this.t(
          'This request is no longer active or you cannot manage it, so it cannot be changed.',
          'هذا الطلب لم يعد نشطاً أو لا تملك صلاحية إدارته، لذا لا يمكن تعديله.',
        )
      : null;
  }

  protected problems(): string[] {
    return draftProblems(this.draft(), this.locale.locale());
  }

  protected save(): void {
    const id = this.instanceId();
    this.touched.set(true);
    if (!id || this.busy() || this.problems().length) return;
    this.busy.set(true);
    this.error.set('');
    this.api
      .updateMainData(id, this.requestId, this.draft().location, draftFields(this.draft()))
      .subscribe({
        next: () => {
          this.busy.set(false);
          this.requestId = newRequestId();
          this.visible.set(false);
          this.saved.emit();
        },
        error: (e) => {
          this.busy.set(false);
          this.error.set(
            apiErrorMessage(e, this.t('The request could not be saved.', 'تعذر حفظ الطلب.')),
          );
        },
      });
  }

  private load(id: string): void {
    this.loading.set(true);
    this.loadError.set('');
    this.error.set('');
    this.touched.set(false);
    this.requestId = newRequestId();
    this.api.mainData(id).subscribe({
      next: (main) => {
        this.main.set(main);
        this.seed = { ...main.location };
        this.draft.set(draftOf(main));
        this.loading.set(false);
      },
      error: (e) => {
        this.loading.set(false);
        this.loadError.set(
          apiErrorMessage(e, this.t('The request could not be loaded.', 'تعذر تحميل الطلب.')),
        );
      },
    });
  }
}
