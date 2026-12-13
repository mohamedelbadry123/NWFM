import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslateModule } from '@ngx-translate/core';
import { ButtonModule } from 'primeng/button';
import { CheckboxModule } from 'primeng/checkbox';
import { InputTextModule } from 'primeng/inputtext';
import { SelectModule } from 'primeng/select';
import { TextareaModule } from 'primeng/textarea';
import { DynamicFormRendererComponent } from '../../shared/components/dynamic-form/dynamic-form-renderer.component';

/** The Form Engine field types an activity type's parameters may use. */
export const PARAMETER_TYPES = [
  { value: 'text', labelKey: 'lookups.parameters.type.text' },
  { value: 'numeric', labelKey: 'lookups.parameters.type.numeric' },
  { value: 'memo', labelKey: 'lookups.parameters.type.memo' },
  { value: 'date', labelKey: 'lookups.parameters.type.date' },
  { value: 'yes_no', labelKey: 'lookups.parameters.type.yes_no' },
  { value: 'single_choice', labelKey: 'lookups.parameters.type.single_choice' },
];

const KEY_PATTERN = /^[a-z][a-z0-9_]*$/;

/** One parameter row as edited; `raw` keeps every property of a field this editor does not touch. */
interface ParameterRow {
  id: number;
  key: string;
  labelEn: string;
  labelAr: string;
  type: string;
  required: boolean;
  /** One choice per line, for a single choice. */
  options: string;
  raw: Record<string, unknown>;
}

let nextId = 1;

function slug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/^[0-9]+/, '');
}

function fromSchema(json: string | null | undefined): ParameterRow[] {
  if (!json?.trim()) return [];
  try {
    const elements = (JSON.parse(json) as { elements?: Record<string, unknown>[] }).elements ?? [];
    return elements.map((e) => ({
      id: nextId++,
      key: String(e['data_name'] ?? ''),
      labelEn: String(e['label_en'] ?? ''),
      labelAr: String(e['label_ar'] ?? ''),
      type: String(e['type'] ?? 'text'),
      required: e['required'] === true,
      options: ((e['choices'] as { label_en?: string; value?: string }[] | undefined) ?? [])
        .map((c) => c.label_en ?? c.value ?? '')
        .join('\n'),
      raw: e,
    }));
  } catch {
    return [];
  }
}

function toElement(row: ParameterRow): Record<string, unknown> {
  const element: Record<string, unknown> = {
    ...row.raw,
    type: row.type,
    label_en: row.labelEn.trim(),
    label_ar: row.labelAr.trim() || row.labelEn.trim(),
    data_name: row.key.trim(),
    required: row.required,
  };
  if (row.type === 'single_choice') {
    const labels = row.options
      .split('\n')
      .map((o) => o.trim())
      .filter(Boolean);
    element['choices'] = labels.map((label) => ({
      value: slug(label) || label,
      label_en: label,
      label_ar: label,
      dependency_value: null,
    }));
    element['multiple'] ??= false;
    element['allow_other'] ??= false;
  } else {
    delete element['choices'];
  }
  return element;
}

/**
 * Edits the parameters an activity type asks for when an activity of it is started, as a Form Engine schema: the
 * same document the form builder writes, so the operations app renders it with the shared form renderer. Fields
 * the editor does not know (rules, descriptions, visibility conditions) are carried through untouched.
 */
@Component({
  selector: 'app-activity-parameters-editor',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormsModule,
    TranslateModule,
    ButtonModule,
    CheckboxModule,
    InputTextModule,
    SelectModule,
    TextareaModule,
    DynamicFormRendererComponent,
  ],
  template: `
    <div class="flex flex-col gap-3" data-testid="parameters-editor">
      @for (row of rows(); track row.id; let i = $index) {
        <div
          class="grid grid-cols-1 gap-2 rounded-lg border border-surface-200 p-3 md:grid-cols-12"
          [attr.data-testid]="'parameter-row'"
        >
          <div class="flex flex-col gap-1 md:col-span-4">
            <label>{{ 'lookups.parameters.labelEn' | translate }}</label>
            <input
              pInputText
              [ngModel]="row.labelEn"
              (ngModelChange)="patch(row, { labelEn: $event })"
              data-testid="parameter-label-en"
            />
          </div>
          <div class="flex flex-col gap-1 md:col-span-4">
            <label>{{ 'lookups.parameters.labelAr' | translate }}</label>
            <input
              pInputText
              dir="rtl"
              [ngModel]="row.labelAr"
              (ngModelChange)="patch(row, { labelAr: $event })"
            />
          </div>
          <div class="flex flex-col gap-1 md:col-span-4">
            <label>{{ 'lookups.parameters.key' | translate }}</label>
            <input
              pInputText
              dir="ltr"
              [ngModel]="row.key"
              (ngModelChange)="patch(row, { key: $event })"
              data-testid="parameter-key"
            />
          </div>
          <div class="flex flex-col gap-1 md:col-span-4">
            <label>{{ 'lookups.parameters.typeLabel' | translate }}</label>
            <p-select
              [options]="types"
              optionValue="value"
              [ngModel]="row.type"
              (ngModelChange)="patch(row, { type: $event })"
              appendTo="body"
              styleClass="w-full"
            >
              <ng-template let-option pTemplate="item">{{
                option.labelKey | translate
              }}</ng-template>
              <ng-template let-option pTemplate="selectedItem">{{
                option?.labelKey | translate
              }}</ng-template>
            </p-select>
          </div>
          <div class="flex items-center gap-2 md:col-span-4 md:pt-6">
            <p-checkbox
              [binary]="true"
              [ngModel]="row.required"
              (ngModelChange)="patch(row, { required: $event })"
              [inputId]="'param-required-' + row.id"
            />
            <label [for]="'param-required-' + row.id">{{
              'lookups.parameters.required' | translate
            }}</label>
          </div>
          <div class="flex items-center justify-end gap-1 md:col-span-4 md:pt-5">
            <p-button
              icon="pi pi-arrow-up"
              [text]="true"
              severity="secondary"
              [disabled]="i === 0"
              (onClick)="move(i, -1)"
              [attr.aria-label]="'lookups.parameters.moveUp' | translate"
            />
            <p-button
              icon="pi pi-arrow-down"
              [text]="true"
              severity="secondary"
              [disabled]="i === rows().length - 1"
              (onClick)="move(i, 1)"
              [attr.aria-label]="'lookups.parameters.moveDown' | translate"
            />
            <p-button
              icon="pi pi-trash"
              [text]="true"
              severity="danger"
              (onClick)="remove(row)"
              [attr.aria-label]="'common.delete' | translate"
              data-testid="parameter-remove"
            />
          </div>
          @if (row.type === 'single_choice') {
            <div class="flex flex-col gap-1 md:col-span-12">
              <label>{{ 'lookups.parameters.options' | translate }}</label>
              <textarea
                pTextarea
                rows="3"
                [ngModel]="row.options"
                (ngModelChange)="patch(row, { options: $event })"
              ></textarea>
              <small class="text-surface-500">{{
                'lookups.parameters.optionsHint' | translate
              }}</small>
            </div>
          }
          @if (problems().get(row.id); as problem) {
            <small class="text-red-500 md:col-span-12" data-testid="parameter-problem">{{
              problem | translate
            }}</small>
          }
        </div>
      }
      <div>
        <p-button
          icon="pi pi-plus"
          [label]="'lookups.parameters.add' | translate"
          severity="secondary"
          [outlined]="true"
          (onClick)="add()"
          data-testid="parameter-add"
        />
      </div>
      @if (rows().length === 0) {
        <small class="text-surface-500">{{ 'lookups.parameters.none' | translate }}</small>
      } @else if (valid()) {
        <div>
          <p class="mb-2 text-sm font-semibold">{{ 'lookups.parameters.preview' | translate }}</p>
          <app-dynamic-form-renderer [definition]="definition()" />
        </div>
      }
    </div>
  `,
})
export class ActivityParametersEditorComponent {
  /** The stored schema; read when it changes from outside, not on every edit made here. */
  readonly schemaJson = input<string | null>(null);
  readonly schemaJsonChange = output<string | null>();
  /** Whether every parameter is complete; the host blocks saving while it is not. */
  readonly validChange = output<boolean>();

  protected readonly types = PARAMETER_TYPES;
  protected readonly rows = signal<ParameterRow[]>([]);
  private lastEmitted: string | null | undefined;

  constructor() {
    effect(() => {
      const incoming = this.schemaJson();
      untracked(() => {
        if (incoming === this.lastEmitted) return;
        this.rows.set(fromSchema(incoming));
        this.lastEmitted = incoming;
        this.validChange.emit(this.valid());
      });
    });
  }

  /** Why a row cannot be saved, by row id; a row without an entry is complete. */
  protected readonly problems = computed(() => {
    const result = new Map<number, string>();
    const seen = new Set<string>();
    for (const row of this.rows()) {
      const key = row.key.trim();
      if (!row.labelEn.trim()) result.set(row.id, 'lookups.parameters.problem.label');
      else if (!KEY_PATTERN.test(key)) result.set(row.id, 'lookups.parameters.problem.key');
      else if (seen.has(key)) result.set(row.id, 'lookups.parameters.problem.duplicate');
      else if (row.type === 'single_choice' && row.options.split('\n').every((o) => !o.trim()))
        result.set(row.id, 'lookups.parameters.problem.options');
      seen.add(key);
    }
    return result;
  });

  protected readonly valid = computed(() => this.problems().size === 0);

  protected readonly definition = computed<Record<string, unknown>>(() => ({
    name_en: 'Parameters',
    name_ar: 'Parameters',
    elements: this.rows().map(toElement),
  }));

  protected add(): void {
    this.update([
      ...this.rows(),
      {
        id: nextId++,
        key: '',
        labelEn: '',
        labelAr: '',
        type: 'text',
        required: false,
        options: '',
        raw: {},
      },
    ]);
  }

  protected remove(row: ParameterRow): void {
    this.update(this.rows().filter((r) => r !== row));
  }

  protected move(index: number, by: number): void {
    const next = [...this.rows()];
    const [item] = next.splice(index, 1);
    next.splice(index + by, 0, item);
    this.update(next);
  }

  protected patch(row: ParameterRow, change: Partial<ParameterRow>): void {
    const updated = { ...row, ...change };
    // A key typed by nobody follows the English label until the author sets it.
    if (change.labelEn !== undefined && (!row.key || row.key === slug(row.labelEn))) {
      updated.key = slug(change.labelEn);
    }
    this.update(this.rows().map((r) => (r === row ? updated : r)));
  }

  private update(rows: ParameterRow[]): void {
    this.rows.set(rows);
    const json = rows.length
      ? JSON.stringify({
          name_en: 'Parameters',
          name_ar: 'Parameters',
          elements: rows.map(toElement),
        })
      : null;
    this.lastEmitted = json;
    this.schemaJsonChange.emit(json);
    this.validChange.emit(this.valid());
  }
}
