import {
  ChangeDetectionStrategy,
  Component,
  EventEmitter,
  Input,
  OnInit,
  Output,
  inject,
  signal,
} from '@angular/core';
import { MoreInfoGridComponent } from './more-info-grid.component';
import {
  MoreInfoSourceBrowserComponent,
  sourcePath,
  type MoreInfoPick,
} from './more-info-source-browser.component';
import { fits, lastRow, placeField, positionFields } from './more-info-placement';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { LocaleService } from '@core/i18n/locale.service';
import { WorkflowMappingService } from '../mapping/workflow-mapping.service';
import type { MappingDefinitionChoice, MappingTreePin } from '../mapping/mapping.models';
import {
  moveItem,
  type MoreInfoLayout,
  type MoreInfoPlacement,
  type MoreInfoSection,
  type MoreInfoField,
  type MoreInfoSelector,
  type MoreInfoSourceChoice,
} from './more-info.models';

type EditorPin = { definitionId: string; versionId: string };

@Component({
  selector: 'app-workflow-more-info-editor',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, MoreInfoGridComponent, MoreInfoSourceBrowserComponent],
  templateUrl: './workflow-more-info-editor.component.html',
  styleUrl: './workflow-more-info-editor.component.css',
})
export class WorkflowMoreInfoEditorComponent implements OnInit {
  @Input({ required: true }) layout!: MoreInfoLayout;
  @Input({ required: true }) owner!: () => EditorPin;
  @Input({ required: true }) root!: () => EditorPin;
  @Input({ required: true }) saveDraft!: () => Promise<void>;
  @Input() variables: { variableKey: string; dataType: string; isSensitive: boolean }[] = [];
  @Input() readonly = false;
  @Input() embedded = false;
  @Input() bilingualSections = false;
  protected readonly parents = signal<MappingDefinitionChoice[]>([]);
  protected readonly currentParent = signal<string | undefined>(undefined);
  private catalogRoot?: EditorPin;
  @Output() layoutChange = new EventEmitter<MoreInfoLayout>();
  private readonly locale = inject(LocaleService);
  private readonly api = inject(WorkflowMappingService);
  protected readonly loading = signal(false);
  protected readonly error = signal(false);
  protected readonly related = signal<MappingDefinitionChoice[]>([]);
  protected readonly local = signal<MoreInfoSourceChoice[]>([]);
  protected readonly picked = signal<MoreInfoPick | null>(null);
  protected readonly moving = signal<{ section: string; field: string } | null>(null);
  protected readonly span = signal(2);
  protected readonly hover = signal('');
  protected editorDirection() {
    return this.locale.isRtl() ? 'rtl' : 'ltr';
  }
  protected positionOf(section: MoreInfoSection, field: MoreInfoField) {
    return positionFields(section.fields).find((f) => f.id === field.id)!.placement;
  }
  protected readonly sizes = [2, 3, 6];
  protected readonly slots = [1, 2, 3, 4, 5, 6];
  protected readonly inspecting = signal<string | null>(null);
  protected readonly narrow = signal(false);
  protected readonly previewLanguage = signal<'ar' | 'en'>(this.locale.isRtl() ? 'ar' : 'en');
  protected readonly sourceFailure = signal(false);
  protected previewFields(fields: MoreInfoField[]) {
    return fields.map((f) => ({
      id: f.id,
      placement: f.placement,
      label: this.previewText(f.labelEn, f.labelAr),
      text: this.exampleValue(f),
    }));
  }
  protected previewText(en: string, ar: string) {
    return this.previewLanguage() === 'ar' ? ar || en : en || ar;
  }
  protected rows(section: MoreInfoSection) {
    const last = this.endRow(section);
    return Array.from({ length: Math.min(lastRow, last + 1) }, (_, i) => i + 1);
  }
  private endRow(section: MoreInfoSection) {
    return Math.max(0, ...positionFields(section.fields).map((f) => f.placement.row));
  }
  protected rowFields(section: MoreInfoSection, row: number) {
    return positionFields(section.fields).filter((f) => f.placement.row === row);
  }
  protected emptySlot(section: MoreInfoSection, row: number, column: number) {
    return fits(
      section.fields,
      { row, column, span: 1 },
      this.moving()?.field ?? this.picker()?.field,
    );
  }
  protected canPlace(section: MoreInfoSection, row: number, column: number) {
    if (
      this.readonly ||
      (!this.moving() && (this.picker()?.section !== section.id || !this.canApply()))
    )
      return false;
    return fits(
      section.fields,
      { row, column, span: this.span() },
      this.moving()?.field ?? this.picker()?.field,
    );
  }
  protected lift(section: MoreInfoSection, field: MoreInfoField, event?: DragEvent) {
    if (this.readonly) return;
    this.moving.set({ section: section.id, field: field.id });
    this.span.set(positionFields(section.fields).find((f) => f.id === field.id)!.placement.span);
    this.picker.set(null);
    this.picked.set(null);
    event?.dataTransfer?.setData('text/plain', field.id);
  }
  protected pick(value: MoreInfoPick) {
    if (this.workflow() !== value.version) {
      this.mode = 'BusinessKey';
      this.inputKey = '';
      this.multiple = 'Attention';
    }
    this.moving.set(null);
    this.workflow.set(value.version);
    this.picked.set(value);
  }
  protected cancelPlacement() {
    this.moving.set(null);
    this.picked.set(null);
    this.picker.set(null);
  }
  protected over(event: DragEvent, section: MoreInfoSection, row: number, column: number) {
    if (this.canPlace(section, row, column)) event.preventDefault();
  }
  protected place(section: MoreInfoSection, row: number, column: number, event?: DragEvent) {
    event?.preventDefault();
    if (!this.canPlace(section, row, column)) return;
    const placement = { row, column, span: this.span() },
      moving = this.moving();
    if (moving) {
      const field = this.layout.sections
        .find((s) => s.id === moving.section)
        ?.fields.find((f) => f.id === moving.field);
      if (!field) return;
      this.change(
        this.layout.sections.map((s) =>
          s.id === section.id
            ? { ...s, fields: placeField(s.fields, field, placement) }
            : s.id === moving.section
              ? { ...s, fields: s.fields.filter((f) => f.id !== field.id) }
              : s,
        ),
      );
      this.cancelPlacement();
      this.inspecting.set(field.id);
    } else this.apply(section, placement);
  }
  protected insertRow(section: MoreInfoSection, row: number) {
    if (this.endRow(section) >= lastRow) return;
    this.patchSection(section.id, {
      fields: positionFields(section.fields).map((f) =>
        f.placement.row >= row
          ? { ...f, placement: { ...f.placement, row: f.placement.row + 1 } }
          : f,
      ),
    });
  }
  protected resize(section: MoreInfoSection, field: MoreInfoField, width: number) {
    const p = positionFields(section.fields).find((f) => f.id === field.id)!.placement;
    const place = { ...p, span: width };
    if (fits(section.fields, place, field.id))
      this.patchSection(section.id, { fields: placeField(section.fields, field, place) });
  }
  protected canResize(section: MoreInfoSection, field: MoreInfoField, width: number) {
    const p = positionFields(section.fields).find((f) => f.id === field.id)!.placement;
    return fits(section.fields, { ...p, span: width }, field.id);
  }
  protected sizeLabel(width: number) {
    return width === 6
      ? this.t('Full width', 'عرض كامل')
      : width === 3
        ? this.t('Half width', 'نصف العرض')
        : this.t('One third', 'ثلث العرض');
  }
  protected inspect(field: MoreInfoField) {
    this.inspecting.set(this.inspecting() === field.id ? null : field.id);
  }
  protected unavailable(field: MoreInfoField) {
    if (this.readonly || this.loading() || this.error()) return false;
    const key = this.sourceKey(field.source);
    if (!field.selector) return !this.partial() && !this.localKeys.has(key);
    const version = field.selector.workflowVersionId;
    const workflow = this.related().find(
      (w) => w.versionId === version && w.definitionId === field.selector!.workflowDefinitionId,
    );
    if (!workflow) return !this.sourceFailure();
    const keys = this.relatedKeys().get(version);
    return keys !== undefined && !keys.has(key);
  }
  private localKeys = new Set<string>();
  private readonly relatedKeys = signal(new Map<string, Set<string>>());
  private relatedRequests = new Map<string, Promise<MoreInfoSourceChoice[]>>();
  protected readonly loadRelated = (wf: MappingDefinitionChoice) => {
    const id = wf.versionId;
    const existing = this.relatedRequests.get(id);
    if (existing) return existing;
    const request = this.request;
    const root = this.catalogRoot ?? this.root();
    const pending = firstValueFrom(this.api.moreInfoSources(root.definitionId, root.versionId, wf))
      .then(({ sources }) => {
        if (request !== this.request) return [];
        this.rememberSources(sources);
        this.relatedKeys.update((keys) =>
          new Map(keys).set(id, new Set(sources.map((s) => this.sourceKey(s.reference)))),
        );
        return sources;
      })
      .catch((err: unknown) => {
        if (request === this.request) this.relatedRequests.delete(id);
        throw err;
      });
    this.relatedRequests.set(id, pending);
    return pending;
  };
  protected readonly picker = signal<{ section: string; field?: string } | null>(null);
  protected readonly workflow = signal('');

  protected readonly previewing = signal(false);
  protected readonly showExamples = signal(true);
  private readonly sourceDetails = signal<ReadonlyMap<string, MoreInfoSourceChoice>>(new Map());
  protected mode: MoreInfoSelector['mode'] = 'BusinessKey';
  protected inputKey = '';
  protected multiple: MoreInfoSelector['multipleMatches'] = 'Attention';

  private request = 0;

  protected readonly partial = signal(false);
  ngOnInit() {
    if (!this.readonly) void this.reload();
  }
  protected t(en: string, ar: string) {
    return this.locale.isRtl() ? ar || en : en || ar;
  }
  private change(sections: MoreInfoSection[], treeRoot = this.layout.treeRoot) {
    if (this.readonly) return;
    const owner = this.owner();
    const needsRoot = sections.some((section) =>
      section.fields.some(
        (field) => !field.selector && field.source.workflowVersionId !== owner.versionId,
      ),
    );
    this.layoutChange.emit({ sections, ...(needsRoot && treeRoot ? { treeRoot } : {}) });
  }
  protected addSection() {
    this.change([
      ...this.layout.sections,
      { id: crypto.randomUUID(), labelEn: '', labelAr: '', fields: [] },
    ]);
  }
  protected patchSection(id: string, patch: Partial<MoreInfoSection>) {
    this.change(
      this.layout.sections.map((section) =>
        section.id === id ? { ...section, ...patch } : section,
      ),
    );
  }
  protected moveSection(index: number, offset: number) {
    this.change(moveItem(this.layout.sections, index, offset));
  }
  protected readonly pendingRemoval = signal<string | null>(null);
  protected removeSection(id: string) {
    if (this.readonly || this.pendingRemoval() !== id) return;
    this.pendingRemoval.set(null);
    if (this.picker()?.section === id) this.picker.set(null);
    this.change(this.layout.sections.filter((section) => section.id !== id));
  }
  protected removeField(section: MoreInfoSection, id: string) {
    if (this.picker()?.field === id) this.picker.set(null);
    this.patchSection(section.id, { fields: section.fields.filter((field) => field.id !== id) });
  }
  protected patchField(section: MoreInfoSection, id: string, patch: Partial<MoreInfoField>) {
    this.patchSection(section.id, {
      fields: section.fields.map((field) => (field.id === id ? { ...field, ...patch } : field)),
    });
  }
  protected byVersion(version: string) {
    return (workflow: MappingDefinitionChoice) => workflow.versionId === version;
  }
  protected describe(choice: MoreInfoSourceChoice) {
    return sourcePath(choice);
  }
  protected describeSavedSource(field: MoreInfoField): string {
    const source = this.sourceDetails().get(this.sourceKey(field.source));
    if (source) return this.describe(source);
    const label = field.source.fieldKey.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ');
    return label || this.t('Source details unavailable', 'تفاصيل المصدر غير متاحة');
  }

  protected exampleValue(field: MoreInfoField): string {
    if (!this.showExamples())
      return this.previewText('Waiting for source data', 'في انتظار بيانات المصدر');
    const source = this.sourceDetails().get(this.sourceKey(field.source));
    switch (source?.schema?.type) {
      case 'boolean':
        return this.previewText('Yes', 'نعم');
      case 'integer':
      case 'number':
        return '42';
      case 'object':
      case 'array':
        return this.previewText('Structured data', 'بيانات منظمة');
      default:
        return this.previewText('Example value', 'قيمة توضيحية');
    }
  }

  private rememberSources(sources: MoreInfoSourceChoice[]): void {
    this.sourceDetails.update(
      (known) =>
        new Map([
          ...known,
          ...sources.map((source) => [this.sourceKey(source.reference), source] as const),
        ]),
    );
  }
  protected sourceKey(reference: MoreInfoField['source']) {
    return JSON.stringify([
      reference.workflowDefinitionId,
      reference.workflowVersionId,
      reference.nodeKey,
      reference.kind,
      reference.fieldKey,
      reference.jsonPointer,
      reference.formId,
      reference.formStepId,
      reference.formVersion,
    ]);
  }
  protected async reload() {
    const request = ++this.request;
    this.loading.set(true);
    this.error.set(false);
    this.sourceFailure.set(false);
    this.partial.set(false);
    this.relatedRequests.clear();
    this.relatedKeys.set(new Map());
    this.localKeys.clear();
    this.sourceDetails.set(new Map());
    this.local.set([]);
    this.picked.set(null);
    this.related.set([]);
    this.parents.set([]);
    const optional = async <T>(promise: Promise<T>, fallback: T) => {
      try {
        return await promise;
      } catch {
        if (request === this.request) this.partial.set(true);
        return fallback;
      }
    };
    try {
      await optional(this.saveDraft(), undefined);
      if (request !== this.request) return;
      const owner = this.owner();
      let root = this.root();
      if (!this.embedded) {
        const parents = await optional(
          firstValueFrom(this.api.moreInfoParents(owner.definitionId, owner.versionId)),
          [],
        );
        if (request !== this.request) return;
        this.parents.set(parents);
        const pinned = this.layout.treeRoot?.workflowVersionId;
        const chosen =
          parents.find((parent) => parent.versionId === (pinned || this.currentParent())) ??
          (!pinned && this.currentParent() === undefined && parents.length === 1
            ? parents[0]
            : undefined);
        if (chosen) root = { definitionId: chosen.definitionId, versionId: chosen.versionId };
        this.currentParent.set(chosen?.versionId || pinned || '');
      }
      this.catalogRoot = root;
      const [childCatalog, parentCatalog, related] = await Promise.all([
        firstValueFrom(this.api.moreInfoSources(owner.definitionId, owner.versionId)),
        root.versionId === owner.versionId
          ? { sources: [] }
          : optional(firstValueFrom(this.api.moreInfoSources(root.definitionId, root.versionId)), {
              sources: [],
            }),
        optional(firstValueFrom(this.api.moreInfoRelated(root.definitionId, root.versionId)), null),
      ]);
      if (request !== this.request) return;
      const sources = [...childCatalog.sources, ...parentCatalog.sources];
      this.local.set([
        ...new Map(sources.map((source) => [this.sourceKey(source.reference), source])).values(),
      ]);
      this.rememberSources(this.local());
      this.localKeys = new Set(this.local().map((s) => this.sourceKey(s.reference)));
      this.related.set(related ?? []);
      this.sourceFailure.set(related === null);
      const bound = new Set(
        this.layout.sections.flatMap((s) => s.fields.map((f) => f.selector?.workflowVersionId)),
      );
      for (const workflow of (related ?? []).filter((w) => bound.has(w.versionId))) {
        if (request !== this.request) return;
        await optional(this.loadRelated(workflow), []);
      }
    } catch {
      if (request === this.request) {
        this.sourceFailure.set(true);
        this.error.set(true);
      }
    } finally {
      if (request === this.request) this.loading.set(false);
    }
  }
  protected async begin(section: MoreInfoSection, field?: MoreInfoField) {
    this.picker.set({ section: section.id, field: field?.id });
    this.mode = field?.selector?.mode ?? 'BusinessKey';
    this.inputKey = field?.selector?.inputKey ?? '';
    this.multiple = field?.selector?.multipleMatches ?? 'Attention';
    this.moving.set(null);
    this.picked.set(null);
    this.workflow.set(field?.selector?.workflowVersionId ?? '');
    this.span.set(field?.placement?.span ?? 2);
    if (!field) return;
    const current = this.picker();
    const version = field.selector?.workflowVersionId ?? '';
    const related = this.related().find(
      (w) => w.versionId === version && w.definitionId === field.selector?.workflowDefinitionId,
    );
    try {
      const choices = related ? await this.loadRelated(related) : version ? [] : this.local();
      const choice = choices.find(
        (c) => this.sourceKey(c.reference) === this.sourceKey(field.source),
      );
      if (this.picker() === current && !this.picked() && choice)
        this.picked.set({ choice, version });
    } catch {
      // The source browser exposes a retry action when the workflow is expanded.
    }
  }
  protected allowedInputs() {
    const types =
      this.mode === 'InstanceLink' ? ['String', 'Guid'] : ['String', 'Guid', 'Integer', 'Decimal'];
    return this.variables.filter(
      (variable) => !variable.isSensitive && types.includes(variable.dataType),
    );
  }
  protected canApply() {
    return (
      !this.loading() &&
      !this.error() &&
      !!this.picked() &&
      (!this.workflow() ||
        (this.inputKey
          ? this.allowedInputs().some((v) => v.variableKey === this.inputKey)
          : this.mode !== 'InstanceLink'))
    );
  }
  protected apply(section: MoreInfoSection, target?: MoreInfoPlacement) {
    const picker = this.picker(),
      choice = this.picked()?.choice;
    if (!this.canApply() || !choice || !picker || picker.section !== section.id) return;
    const source = choice.reference;
    const old = section.fields.find((field) => field.id === picker.field);
    const placement =
      target ??
      (old
        ? positionFields(section.fields).find((f) => f.id === old.id)!.placement
        : { row: this.endRow(section) + 1, column: 1, span: this.span() });
    if (!fits(section.fields, placement, old?.id)) return;
    const field: MoreInfoField = {
      id: old?.id ?? crypto.randomUUID(),
      labelEn: old?.labelEn ?? choice.label,
      labelAr: old?.labelAr ?? '',
      source,
    };
    if (this.workflow()) {
      const relatedRoot = this.related().find((item) => item.versionId === this.workflow());
      if (!relatedRoot) return;
      field.selector = {
        mode: this.mode,
        workflowDefinitionId: relatedRoot.definitionId,
        workflowVersionId: relatedRoot.versionId,
        ...(this.inputKey ? { inputKey: this.inputKey } : {}),
        multipleMatches: this.mode === 'InstanceLink' ? 'Attention' : this.multiple,
      };
    }
    let treeRoot: MappingTreePin | undefined = this.layout.treeRoot;
    if (!field.selector && source.workflowVersionId !== this.owner().versionId) {
      const root = this.catalogRoot ?? this.root();
      treeRoot = { workflowDefinitionId: root.definitionId, workflowVersionId: root.versionId };
    }
    this.change(
      this.layout.sections.map((item) =>
        item.id !== section.id
          ? item
          : {
              ...item,
              fields: placeField(item.fields, field, placement),
            },
      ),
      treeRoot,
    );
    this.cancelPlacement();
    this.inspecting.set(field.id);
  }
}
