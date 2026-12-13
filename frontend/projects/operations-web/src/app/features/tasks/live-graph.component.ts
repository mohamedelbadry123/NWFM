import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import type {
  ActivityMap,
  ActivityMapEdge,
  ActivityMapNode,
} from '@ops/core/api/operations.models';
import { statusEntry } from '@ops/core/api/status-catalog';
import { LocaleService } from '@ops/core/i18n/locale.service';

interface GraphLayoutNode {
  node: ActivityMapNode;
  width: number;
  height: number;
  cx: number;
  cy: number;
  shape: 'circle' | 'diamond' | 'rect';
}

const GATEWAYS = new Set([
  'ExclusiveGateway',
  'InclusiveGateway',
  'ParallelGateway',
  'JoinGateway',
]);

/**
 * A Task Type visit opened on its own, focused on the map apart from the current positions. Its own status is shown,
 * so an earlier visit of a node that is current again (rework) is never presented as the current one.
 */
export interface MapSelection {
  nodeKey: string;
  label: string;
  status: string;
  isCurrent: boolean;
}

/**
 * The CSS classes of a map node: its own state, whether it lies ahead of a current position, and whether it is the
 * selected visit's node.
 */
export function mapNodeClass(node: ActivityMapNode, selected = false): string {
  const future = node.future ? ` live-node--${node.future.toLowerCase()}` : '';
  return `live-node live-node--${node.state.toLowerCase()}${future}${selected ? ' live-node--selected' : ''}`;
}

/** The CSS classes of a connection: walked, leading into the current work, or a path ahead (dashed when decided). */
export function mapEdgeClass(
  edge: ActivityMapEdge,
  from: ActivityMapNode | undefined,
  to: ActivityMapNode | undefined,
): string {
  if (from?.state === 'Failed' || to?.state === 'Failed') return 'live-edge live-edge--failed';
  if (to?.state === 'Active' && from?.state === 'Completed') return 'live-edge live-edge--active';
  if (edge.future)
    return `live-edge ${edge.conditional ? 'live-edge--possible' : 'live-edge--next'}`;
  if (from?.state === 'Completed' && to?.state === 'Completed') return 'live-edge live-edge--done';
  return 'live-edge';
}

/**
 * The main workflow as designed, coloured by where the field activity has been, every current position (parallel
 * Task Types all show) and the paths that may follow. It draws the map the overview sends; refreshing the page
 * refreshes it.
 */
@Component({
  selector: 'ops-live-graph',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './live-graph.component.css',
  template: `
    <div class="live-graph-shell" data-testid="activity-map">
      <div class="mb-4 flex flex-wrap items-center justify-between gap-3">
        @if (currentNodes().length) {
          <div
            class="flex items-center gap-3 rounded-xl border border-violet-300/50 bg-violet-50 px-4 py-2.5 dark:border-violet-800 dark:bg-violet-900/30"
          >
            <span class="live-legend live-legend--active"></span>
            <div class="min-w-0">
              <p
                class="text-[11px] font-semibold uppercase tracking-widest text-violet-700 dark:text-violet-200"
              >
                {{ t('Now at', 'الموضع الحالي') }}
              </p>
              <p class="truncate text-sm font-semibold" data-testid="map-current">
                {{ currentLabel() }}
              </p>
            </div>
          </div>
        } @else {
          <span></span>
        }
        @if (selection(); as picked) {
          <div
            class="flex items-center gap-3 rounded-xl border border-sky-300/60 bg-sky-50 px-4 py-2.5 dark:border-sky-800 dark:bg-sky-900/30"
            data-testid="map-selected"
          >
            <span class="live-legend live-legend--selected"></span>
            <div class="min-w-0">
              <p
                class="text-[11px] font-semibold uppercase tracking-widest text-sky-700 dark:text-sky-200"
              >
                {{ t('Selected task type', 'نوع المهمة المحدد') }}
              </p>
              <p class="truncate text-sm font-semibold">
                {{ picked.label }} ·
                <span data-testid="map-selected-state">{{
                  picked.isCurrent ? t('Current', 'حالية') : picked.status
                }}</span>
              </p>
            </div>
          </div>
        }
        <ul class="flex flex-wrap gap-3 text-xs font-medium text-[var(--p-text-muted-color)]">
          <li class="flex items-center gap-1.5">
            <span class="live-legend live-legend--completed"></span>{{ stateLabel('Completed') }}
          </li>
          <li class="flex items-center gap-1.5">
            <span class="live-legend live-legend--active"></span>{{ stateLabel('Active') }}
          </li>
          @if (selection()) {
            <li class="flex items-center gap-1.5">
              <span class="live-legend live-legend--selected"></span>{{ t('Selected', 'المحدد') }}
            </li>
          }
          <li class="flex items-center gap-1.5">
            <span class="live-legend live-legend--possible"></span>{{ t('May follow', 'قد تليها') }}
          </li>
          <li class="flex items-center gap-1.5">
            <span class="live-legend live-legend--failed"></span>{{ stateLabel('Failed') }}
          </li>
          <li class="flex items-center gap-1.5">
            <span class="live-legend live-legend--pending"></span>{{ stateLabel('Pending') }}
          </li>
        </ul>
      </div>

      @if (layoutNodes().length === 0) {
        <p class="py-16 text-center text-sm text-[var(--p-text-muted-color)]">
          {{ t('This workflow has no diagram.', 'لا يوجد مخطط لسير العمل هذا.') }}
        </p>
      } @else {
        <div
          #canvas
          class="live-graph-canvas"
          dir="ltr"
          (pointerdown)="onPointerDown($event)"
          (pointermove)="onPointerMove($event)"
          (pointerup)="onPointerUp()"
          (pointercancel)="onPointerUp()"
          (wheel)="onWheel($event)"
        >
          <svg
            [attr.viewBox]="viewBox()"
            [attr.width]="world().width"
            [attr.height]="world().height"
            class="live-graph-svg"
            role="img"
            [style.transform]="'translate(' + panX() + 'px,' + panY() + 'px) scale(' + zoom() + ')'"
            [attr.aria-label]="t('Workflow diagram', 'مخطط سير العمل')"
          >
            @for (edge of map().edges; track edge.fromNodeKey + '→' + edge.toNodeKey) {
              <path [attr.d]="edgePath(edge)" [attr.class]="edgeClass(edge)" fill="none" />
            }
            @for (n of layoutNodes(); track n.node.nodeKey) {
              <g [attr.data-node]="n.node.nodeKey" [attr.data-state]="n.node.state">
                @if (n.shape === 'circle') {
                  <circle
                    [attr.cx]="n.cx"
                    [attr.cy]="n.cy"
                    r="32"
                    [attr.class]="nodeClass(n.node)"
                  />
                  <text
                    [attr.x]="n.cx"
                    [attr.y]="n.cy + 5"
                    text-anchor="middle"
                    class="live-node-label"
                  >
                    {{ label(n.node) }}
                  </text>
                } @else if (n.shape === 'diamond') {
                  <polygon [attr.points]="diamondPoints(n)" [attr.class]="nodeClass(n.node)" />
                  <text
                    [attr.x]="n.cx"
                    [attr.y]="n.cy + 5"
                    text-anchor="middle"
                    class="live-node-label"
                  >
                    {{ label(n.node) }}
                  </text>
                } @else {
                  <rect
                    [attr.x]="n.node.x"
                    [attr.y]="n.node.y"
                    [attr.width]="n.width"
                    [attr.height]="n.height"
                    rx="16"
                    [attr.class]="nodeClass(n.node)"
                  />
                  <text
                    [attr.x]="n.cx"
                    [attr.y]="n.cy + 5"
                    text-anchor="middle"
                    class="live-node-title"
                  >
                    {{ label(n.node) }}
                  </text>
                }
              </g>
            }
          </svg>
          <div class="live-zoom-bar">
            <button
              type="button"
              (click)="zoomOut(); $event.stopPropagation()"
              [attr.aria-label]="t('Zoom out', 'تصغير')"
            >
              −
            </button>
            <span>{{ (zoom() * 100).toFixed(0) }}%</span>
            <button
              type="button"
              (click)="zoomIn(); $event.stopPropagation()"
              [attr.aria-label]="t('Zoom in', 'تكبير')"
            >
              +
            </button>
            <button
              type="button"
              (click)="fitView(); $event.stopPropagation()"
              [attr.aria-label]="t('Fit to view', 'ملاءمة العرض')"
            >
              ⊡
            </button>
          </div>
        </div>
      }
    </div>
  `,
})
export class LiveGraphComponent {
  private readonly locale = inject(LocaleService);
  private readonly canvasRef = viewChild<ElementRef<HTMLElement>>('canvas');

  /** The activity's main workflow map, with its genuine current positions. */
  readonly map = input.required<ActivityMap>();
  /** A Task Type visit opened on its own, focused on the map; its node keeps its real state. */
  readonly selection = input<MapSelection | null>(null);

  protected readonly zoom = signal(1);
  protected readonly panX = signal(0);
  protected readonly panY = signal(0);

  private fitted = false;
  private panning: { startX: number; startY: number; origX: number; origY: number } | null = null;

  protected readonly layoutNodes = computed(() =>
    this.map().nodes.map((node) => this.toLayout(node)),
  );

  protected readonly layoutByKey = computed(
    () => new Map(this.layoutNodes().map((n) => [n.node.nodeKey, n])),
  );

  /** Every current position, in the map's order: one per Task Type in progress, parallel ones included. */
  protected readonly currentNodes = computed(() => {
    const current = new Set(this.map().currentNodeKeys);
    return this.layoutNodes().filter((n) => current.has(n.node.nodeKey));
  });

  protected readonly currentLabel = computed(() =>
    this.currentNodes()
      .map((n) => this.label(n.node))
      .join(' · '),
  );

  protected readonly world = computed(() => {
    const nodes = this.layoutNodes();
    if (nodes.length === 0) return { minX: 0, minY: 0, width: 800, height: 420 };
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = 0;
    let maxY = 0;
    for (const n of nodes) {
      minX = Math.min(minX, n.node.x);
      minY = Math.min(minY, n.node.y);
      maxX = Math.max(maxX, n.node.x + n.width);
      maxY = Math.max(maxY, n.node.y + n.height);
    }
    const pad = 72;
    return {
      minX: minX - pad,
      minY: minY - pad,
      width: Math.max(maxX - minX + pad * 2, 480),
      height: Math.max(maxY - minY + pad * 2, 320),
    };
  });

  protected readonly viewBox = computed(() => {
    const w = this.world();
    return `${w.minX} ${w.minY} ${w.width} ${w.height}`;
  });

  constructor() {
    // Fit once the first map is drawn; a refreshed map keeps the reader's zoom and pan.
    effect(() => {
      const drawn = this.layoutNodes().length > 0 && !!this.canvasRef();
      untracked(() => {
        if (!drawn || this.fitted) return;
        this.fitted = true;
        requestAnimationFrame(() => this.fitView());
      });
    });
  }

  /** A map state's legend label, as the API words it. */
  protected stateLabel(code: string): string {
    const entry = statusEntry('map', code);
    return entry ? this.locale.t(entry.nameEn, entry.nameAr) : code;
  }

  protected t(en: string, ar: string): string {
    return this.locale.t(en, ar);
  }

  protected label(node: ActivityMapNode): string {
    return node.name || node.nodeKey.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ');
  }

  protected edgePath(edge: ActivityMapEdge): string {
    const from = this.layoutByKey().get(edge.fromNodeKey);
    const to = this.layoutByKey().get(edge.toNodeKey);
    if (!from || !to) return '';
    const mx = (from.cx + to.cx) / 2;
    const my = (from.cy + to.cy) / 2;
    return `M ${from.cx} ${from.cy} Q ${mx} ${my} ${to.cx} ${to.cy}`;
  }

  protected edgeClass(edge: ActivityMapEdge): string {
    return mapEdgeClass(
      edge,
      this.layoutByKey().get(edge.fromNodeKey)?.node,
      this.layoutByKey().get(edge.toNodeKey)?.node,
    );
  }

  protected nodeClass(node: ActivityMapNode): string {
    return mapNodeClass(node, this.selection()?.nodeKey === node.nodeKey);
  }

  protected diamondPoints(n: GraphLayoutNode): string {
    const { cx, cy, width, height } = n;
    return `${cx},${cy - height / 2} ${cx + width / 2},${cy} ${cx},${cy + height / 2} ${cx - width / 2},${cy}`;
  }

  protected zoomIn(): void {
    this.zoom.update((z) => Math.min(2.4, +(z + 0.15).toFixed(2)));
  }

  protected zoomOut(): void {
    this.zoom.update((z) => Math.max(0.4, +(z - 0.15).toFixed(2)));
  }

  protected fitView(): void {
    const canvas = this.canvasRef()?.nativeElement;
    const world = this.world();
    if (!canvas || !canvas.clientWidth) {
      this.zoom.set(1);
      this.panX.set(0);
      this.panY.set(0);
      return;
    }
    const scale = Math.min(
      canvas.clientWidth / world.width,
      canvas.clientHeight / world.height,
      1.35,
    );
    this.zoom.set(Math.max(0.4, +scale.toFixed(2)));
    this.panX.set((canvas.clientWidth - world.width * this.zoom()) / 2);
    this.panY.set((canvas.clientHeight - world.height * this.zoom()) / 2);
  }

  protected onPointerDown(event: PointerEvent): void {
    if (event.button !== 0 || (event.target as HTMLElement).closest('button')) return;
    this.panning = {
      startX: event.clientX,
      startY: event.clientY,
      origX: this.panX(),
      origY: this.panY(),
    };
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  }

  protected onPointerMove(event: PointerEvent): void {
    if (!this.panning) return;
    this.panX.set(this.panning.origX + (event.clientX - this.panning.startX));
    this.panY.set(this.panning.origY + (event.clientY - this.panning.startY));
  }

  protected onPointerUp(): void {
    this.panning = null;
  }

  protected onWheel(event: WheelEvent): void {
    event.preventDefault();
    if (event.deltaY < 0) this.zoomIn();
    else this.zoomOut();
  }

  private toLayout(node: ActivityMapNode): GraphLayoutNode {
    const compact =
      GATEWAYS.has(node.activityType) ||
      node.activityType === 'Start' ||
      node.activityType === 'End';
    const width = compact ? 80 : 220;
    const height = compact ? 80 : 88;
    return {
      node,
      width,
      height,
      cx: node.x + width / 2,
      cy: node.y + height / 2,
      shape:
        node.activityType === 'Start' || node.activityType === 'End'
          ? 'circle'
          : compact
            ? 'diamond'
            : 'rect',
    };
  }
}
