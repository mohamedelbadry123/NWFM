import { Component, computed, inject, input, model } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DatePicker } from 'primeng/datepicker';
import { InputText } from 'primeng/inputtext';
import { Message } from 'primeng/message';
import { Select } from 'primeng/select';
import { Textarea } from 'primeng/textarea';
import { GeoMapComponent } from '@nwfm/shared/components/geo-map/geo-map.component';
import type { GeoPoint } from '@nwfm/shared/components/geo-map/google-maps.types';
import { OrgScopeSelectorComponent } from '@nwfm/shared/components/org-scope/org-scope-selector.component';
import type {
  InstancePriority,
  MainDataFields,
  OrgLocation,
} from '@ops/core/api/operations.models';
import { LocaleService } from '@ops/core/i18n/locale.service';

/**
 * What the start and edit dialogs hold while the person fills them in. The operations app no longer asks for a
 * department; `departmentCode` only carries an older request's stored value through an edit unchanged.
 */
export interface InstanceDraft {
  reference: string;
  location: OrgLocation;
  departmentCode: string | null;
  priority: InstancePriority;
  dueAt: Date | null;
  notes: string;
  point: GeoPoint | null;
}

export const EMPTY_LOCATION: OrgLocation = {
  clusterCode: null,
  cbuCode: null,
  branchCode: null,
  operationAreaCode: null,
};

export function emptyDraft(): InstanceDraft {
  return {
    reference: '',
    location: { ...EMPTY_LOCATION },
    departmentCode: null,
    priority: 'NORMAL',
    dueAt: null,
    notes: '',
    point: null,
  };
}

/** The draft as the API takes it. */
export function draftFields(draft: InstanceDraft): MainDataFields {
  return {
    reference: draft.reference,
    departmentCode: draft.departmentCode,
    priority: draft.priority,
    dueAt: draft.dueAt ? draft.dueAt.toISOString() : null,
    notes: draft.notes,
    latitude: draft.point?.lat ?? null,
    longitude: draft.point?.lng ?? null,
    address: draft.point?.address ?? null,
  };
}

/** What still stops the draft from being sent, in the order the person would fix it. */
export function draftProblems(draft: InstanceDraft, lang: 'en' | 'ar'): string[] {
  const t = (en: string, ar: string) => (lang === 'ar' ? ar : en);
  const problems: string[] = [];
  if (!draft.location.clusterCode || !draft.location.cbuCode)
    problems.push(t('Select at least a cluster and CBU.', 'اختر القطاع ووحدة الأعمال على الأقل.'));
  if (!draft.point) problems.push(t('Pick the location on the map.', 'حدد الموقع على الخريطة.'));
  else if (draft.point.lat === 0 && draft.point.lng === 0)
    problems.push(t('0, 0 is not a valid point.', 'النقطة 0، 0 غير صالحة.'));
  if (draft.notes.length > 1000)
    problems.push(
      t('Notes cannot exceed 1000 characters.', 'لا يمكن أن تتجاوز الملاحظات 1000 حرف.'),
    );
  return problems;
}

export const PRIORITIES: { value: InstancePriority; en: string; ar: string; severity: string }[] = [
  { value: 'LOW', en: 'Low', ar: 'منخفضة', severity: 'secondary' },
  { value: 'NORMAL', en: 'Normal', ar: 'عادية', severity: 'info' },
  { value: 'HIGH', en: 'High', ar: 'عالية', severity: 'warn' },
  { value: 'URGENT', en: 'Urgent', ar: 'عاجلة', severity: 'danger' },
];

/**
 * A request's main data, laid out like the management app's field-task create and edit dialogs:
 * reference, priority, due date and notes, then the organization location (the shared
 * cascading picker) and the map point (the shared Google map with manual Lat/Lng).
 */
@Component({
  selector: 'ops-instance-fields',
  standalone: true,
  imports: [
    FormsModule,
    DatePicker,
    InputText,
    Message,
    Select,
    Textarea,
    GeoMapComponent,
    OrgScopeSelectorComponent,
  ],
  template: `
    <div class="flex flex-col gap-4">
      <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div class="flex flex-col gap-2">
          <label for="instance-reference" class="text-sm font-medium">
            {{ t('Reference', 'المرجع') }}
          </label>
          <input
            pInputText
            id="instance-reference"
            name="reference"
            maxlength="256"
            class="w-full"
            [disabled]="disabled()"
            [ngModel]="value().reference"
            (ngModelChange)="patch({ reference: $event })"
            [placeholder]="t('e.g. request or ticket number', 'مثال: رقم الطلب أو البلاغ')"
          />
        </div>
        <div class="flex flex-col gap-2">
          <label for="instance-priority" class="text-sm font-medium">
            {{ t('Priority', 'الأولوية') }} <span class="text-red-500">*</span>
          </label>
          <p-select
            inputId="instance-priority"
            [options]="priorityOptions()"
            optionLabel="label"
            optionValue="value"
            [disabled]="disabled()"
            [ngModel]="value().priority"
            (ngModelChange)="patch({ priority: $event })"
            appendTo="body"
            styleClass="w-full"
          />
        </div>
        <div class="flex flex-col gap-2">
          <label for="instance-due" class="text-sm font-medium">{{ t('Due', 'الاستحقاق') }}</label>
          <p-datepicker
            inputId="instance-due"
            [showTime]="true"
            [showIcon]="true"
            [showClear]="true"
            dateFormat="yy-mm-dd"
            hourFormat="24"
            appendTo="body"
            [disabled]="disabled()"
            [ngModel]="value().dueAt"
            (ngModelChange)="patch({ dueAt: $event ?? null })"
            class="inline-flex w-full [&_.p-inputtext]:w-full"
            inputStyleClass="w-full"
          />
        </div>
        <div class="flex flex-col gap-2 sm:col-span-2">
          <label for="instance-notes" class="text-sm font-medium">{{
            t('Notes', 'ملاحظات')
          }}</label>
          <textarea
            pTextarea
            id="instance-notes"
            rows="3"
            maxlength="1000"
            class="w-full"
            [disabled]="disabled()"
            [ngModel]="value().notes"
            (ngModelChange)="patch({ notes: $event })"
          ></textarea>
        </div>
      </div>

      <div class="flex flex-col gap-2 border-t border-[var(--app-border)] pt-4">
        <span class="text-sm font-semibold">
          {{ t('Location', 'الموقع') }} <span class="text-red-500">*</span>
        </span>
        @if (locationLocked()) {
          <p-message severity="info" styleClass="w-full" [text]="locationLocked()!" />
        }
        <app-org-scope-selector
          mode="single"
          [initialLocation]="locationSeed()"
          [disabled]="disabled() || !!locationLocked()"
          (locationChange)="patch({ location: $event })"
        />
      </div>

      <div class="flex flex-col gap-2 border-t border-[var(--app-border)] pt-4">
        <span class="text-sm font-semibold">
          {{ t('Coordinates', 'الإحداثيات') }} <span class="text-red-500">*</span>
        </span>
        <app-geo-map
          [value]="value().point"
          (valueChange)="patch({ point: $event })"
          [readonly]="disabled() || !!locationLocked()"
          height="300px"
        />
      </div>
    </div>
  `,
})
export class InstanceFieldsComponent {
  protected readonly locale = inject(LocaleService);

  readonly value = model.required<InstanceDraft>();
  /** A new object re-seeds the cascading picker (it seeds on identity, not on content). */
  readonly locationSeed = input<OrgLocation | null>(null);
  readonly disabled = input(false);
  /** Why the location and map cannot change, when they cannot. */
  readonly locationLocked = input<string | null>(null);

  protected readonly priorityOptions = computed(() =>
    PRIORITIES.map((p) => ({ label: this.t(p.en, p.ar), value: p.value })),
  );

  protected t(en: string, ar: string): string {
    return this.locale.t(en, ar);
  }

  protected patch(change: Partial<InstanceDraft>): void {
    this.value.update((draft) => ({ ...draft, ...change }));
  }
}
