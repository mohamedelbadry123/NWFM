import {
  ChangeDetectionStrategy,
  Component,
  ChangeDetectorRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { LocaleService } from '@core/i18n/locale.service';
import type { MappingDefinitionChoice } from '../mapping/mapping.models';
import type { MoreInfoSourceChoice } from './more-info.models';

export interface MoreInfoPick {
  choice: MoreInfoSourceChoice;
  version: string;
}
interface SourceBranch {
  name: string;
  children: Map<string, SourceBranch>;
  fields: MoreInfoSourceChoice[];
}
export function sourcePath(choice: MoreInfoSourceChoice) {
  const crumbs = choice.breadcrumbs;
  return (crumbs.at(-1) === choice.label ? crumbs : [...crumbs, choice.label]).join(' / ');
}
function tree(sources: MoreInfoSourceChoice[]) {
  const root: SourceBranch = { name: '', children: new Map(), fields: [] };
  for (const source of sources) {
    let branch = root;
    const crumbs =
      source.breadcrumbs.at(-1) === source.label
        ? source.breadcrumbs.slice(0, -1)
        : source.breadcrumbs;
    for (const name of crumbs) {
      if (!branch.children.has(name))
        branch.children.set(name, { name, children: new Map(), fields: [] });
      branch = branch.children.get(name)!;
    }
    branch.fields.push(source);
  }
  return root;
}
@Component({
  selector: 'app-more-info-source-browser',
  standalone: true,
  imports: [NgTemplateOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <label
      >{{ t('Find a field', 'البحث عن حقل') }}
      <input
        class="wf-input"
        type="search"
        [value]="query()"
        (input)="query.set($any($event.target).value); limit.set(50)"
      />
    </label>
    <div class="sources">
      @if (query().trim()) {
        @for (hit of results().slice(0, limit()); track hit.choice; let i = $index) {
          <ng-container
            *ngTemplateOutlet="
              leaf;
              context: {
                $implicit: hit.choice,
                version: hit.version,
                title: hit.name + ' / ' + path(hit.choice),
              }
            "
          />
        } @empty {
          <p role="status">
            {{
              t(
                'No matching fields in loaded workflows.',
                'لا توجد حقول مطابقة في مسارات العمل المحمّلة.'
              )
            }}
          </p>
        }
        @if (results().length > limit()) {
          <button type="button" class="wf-btn-secondary" (click)="limit.update(more)">
            {{ t('Show more fields', 'عرض المزيد من الحقول') }}
          </button>
        }
      } @else {
        <details open>
          <summary>{{ t('Current workflow tree', 'شجرة سير العمل الحالية') }}</summary>
          <ng-container
            *ngTemplateOutlet="branch; context: { $implicit: localTree(), version: '' }"
          />
        </details>
        @for (wf of related(); track wf.versionId) {
          <details (toggle)="expanded($event, wf)">
            <summary>{{ wf.name }} · v{{ wf.versionNumber }}</summary>
            @if (trees().get(wf.versionId); as root) {
              <ng-container
                *ngTemplateOutlet="branch; context: { $implicit: root, version: wf.versionId }"
              />
            }
          </details>
        }
      }
      @if (pending().size) {
        <p role="status">{{ t('Loading fields…', 'جارٍ تحميل الحقول…') }}</p>
      }
      @for (wf of related(); track wf.versionId) {
        @if (failed().has(wf.versionId)) {
          <button type="button" class="wf-btn-secondary" (click)="fetch(wf)">
            {{ t('Retry', 'إعادة المحاولة') }} · {{ wf.name }} · v{{ wf.versionNumber }}
          </button>
        }
      }
    </div>
    <ng-template #branch let-node let-version="version">
      @for (child of node.children.values(); track child.name) {
        <details #folder (toggle)="cd.markForCheck()">
          <summary>{{ child.name }}</summary>
          @if (folder.open) {
            <ng-container
              *ngTemplateOutlet="branch; context: { $implicit: child, version: version }"
            />
          }
        </details>
      }
      @for (field of node.fields; track field) {
        <ng-container
          *ngTemplateOutlet="
            leaf;
            context: { $implicit: field, version: version, title: path(field) }
          "
        />
      }
    </ng-template>
    <ng-template #leaf let-field let-version="version" let-title="title">
      <button
        type="button"
        draggable="true"
        class="source"
        [attr.aria-label]="title"
        [title]="title"
        (click)="picked.emit({ choice: field, version })"
        (dragstart)="drag($event, field, version)"
        (dragend)="dragEnded.emit()"
      >
        {{ query().trim() ? title : field.label }}
      </button>
    </ng-template>
  `,
  styles: [
    `
      :host {
        display: grid;
        gap: 0.5rem;
      }
      .sources {
        max-height: 22rem;
        overflow: auto;
        border: 1px solid var(--ds-border);
        border-radius: 0.5rem;
        padding: 0.6rem;
      }
      details details,
      .source {
        margin-inline-start: 1rem;
      }
      summary {
        cursor: pointer;
        padding: 0.3rem;
      }
      .source {
        display: block;
        padding: 0.35rem 0.6rem;
        text-align: start;
        border-radius: 0.3rem;
        cursor: grab;
        overflow-wrap: anywhere;
      }
      .source:hover,
      .source:focus-visible {
        background: var(--ds-primary-soft);
      }
    `,
  ],
})
export class MoreInfoSourceBrowserComponent {
  readonly local = input.required<MoreInfoSourceChoice[]>();
  readonly related = input.required<MappingDefinitionChoice[]>();
  readonly load =
    input.required<(wf: MappingDefinitionChoice) => Promise<MoreInfoSourceChoice[]>>();
  readonly picked = output<MoreInfoPick>();
  readonly dragging = output<MoreInfoPick>();
  readonly dragEnded = output<void>();
  private readonly locale = inject(LocaleService);
  protected readonly query = signal('');
  protected readonly limit = signal(50);
  protected readonly more = (n: number) => n + 50;
  protected readonly pending = signal(new Set<string>());
  protected readonly failed = signal(new Set<string>());
  private readonly loaded = signal(new Map<string, MoreInfoSourceChoice[]>());
  private generation = 0;
  protected readonly localTree = computed(() => tree(this.local()));
  protected readonly trees = computed(
    () => new Map([...this.loaded()].map(([id, fields]) => [id, tree(fields)])),
  );
  protected readonly cd = inject(ChangeDetectorRef);
  protected readonly path = sourcePath;
  protected t(en: string, ar: string) {
    return this.locale.isRtl() ? ar : en;
  }
  protected readonly results = computed(() => {
    const term = this.query().trim().toLocaleLowerCase();
    if (!term) return [];
    const rows = [
      {
        version: '',
        name: this.t('Current workflow tree', 'شجرة سير العمل الحالية'),
        fields: this.local(),
      },
      ...this.related().map((w) => ({
        version: w.versionId,
        name: w.name + ' · v' + w.versionNumber,
        fields: this.loaded().get(w.versionId) ?? [],
      })),
    ];
    return rows.flatMap((w) =>
      w.fields
        .filter((f) =>
          (w.name + ' ' + sourcePath(f) + ' ' + f.reference.fieldKey)
            .toLocaleLowerCase()
            .includes(term),
        )
        .map((choice) => ({ choice, version: w.version, name: w.name })),
    );
  });
  constructor() {
    effect(() => {
      this.related();
      this.generation++;
      this.loaded.set(new Map());
      this.pending.set(new Set());
      this.failed.set(new Set());
    });
    effect((cleanup) => {
      const q = this.query().trim(),
        workflows = this.related();
      if (!q) return;
      let cancelled = false;
      const timer = setTimeout(() => {
        let index = 0;
        const worker = async () => {
          while (!cancelled && index < workflows.length) await this.fetch(workflows[index++]);
        };
        void Promise.all(Array.from({ length: Math.min(3, workflows.length) }, worker));
      }, 180);
      cleanup(() => {
        cancelled = true;
        clearTimeout(timer);
      });
    });
  }
  protected expanded(event: Event, wf: MappingDefinitionChoice) {
    if (event.target === event.currentTarget && (event.target as HTMLDetailsElement).open)
      void this.fetch(wf);
  }
  protected async fetch(wf: MappingDefinitionChoice) {
    const id = wf.versionId;
    if (this.loaded().has(id) || this.pending().has(id)) return;
    const generation = this.generation;
    this.pending.update((ids) => new Set(ids).add(id));
    this.failed.update((ids) => {
      const next = new Set(ids);
      next.delete(id);
      return next;
    });
    try {
      const fields = await this.load()(wf);
      if (this.generation === generation)
        this.loaded.update((rows) => new Map(rows).set(id, fields));
    } catch {
      if (this.generation === generation) this.failed.update((ids) => new Set(ids).add(id));
    } finally {
      if (this.generation === generation)
        this.pending.update((ids) => {
          const next = new Set(ids);
          next.delete(id);
          return next;
        });
    }
  }
  protected drag(event: DragEvent, choice: MoreInfoSourceChoice, version: string) {
    event.dataTransfer?.setData('text/plain', choice.label);
    this.dragging.emit({ choice, version });
  }
}
