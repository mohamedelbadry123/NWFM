import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { OperationsApiService } from '@ops/core/api/operations-api.service';
import type {
  LiveGraph,
  LiveGraphEdge,
  LiveGraphNode,
  LiveGraphRuntimeStatus,
} from '@ops/core/api/operations.models';
import { LocaleService } from '@ops/core/i18n/locale.service';

interface GraphLayoutNode {
  node: LiveGraphNode;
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
 * The designer-drawn graph of one execution, coloured by runtime status, with the current step
 * highlighted. Cloned from the management app's live graph; it refreshes while the execution runs.
 */
@Component({
  selector: 'ops-live-graph',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './live-graph.component.css',
  template: `
    <div class="live-graph-shell">
      <div class="mb-4 flex flex-wrap items-center justify-between gap-3">
        @if (currentNode(); as current) {
          <div
            class="flex items-center gap-3 rounded-xl border border-violet-300/50 bg-violet-50 px-4 py-2.5 dark:border-violet-800 dark:bg-violet-900/30"
          >
            <span class="live-legend live-legend--active"></span>
            <div class="min-w-0">
              <p
                class="text-[11px] font-semibold uppercase tracking-widest text-violet-700 dark:text-violet-200"
              >
                {{ t('Now at', 'الخطوة الحالية') }}
              </p>
              <p class="truncate text-sm font-semibold">{{ label(current.node) }}</p>
            </div>
          </div>
        } @else {
          <span></span>
        }
        <ul class="flex flex-wrap gap-3 text-xs font-medium text-[var(--p-text-muted-color)]">
          <li class="flex items-center gap-1.5">
            <span class="live-legend live-legend--completed"></span>{{ t('Completed', 'مكتملة') }}
          </li>
          <li class="flex items-center gap-1.5">
            <span class="live-legend live-legend--active"></span>{{ t('Current', 'حالية') }}
          </li>
          <li class="flex items-center gap-1.5">
            <span class="live-legend live-legend--failed"></span>{{ t('Failed', 'فاشلة') }}
          </li>
          <li class="flex items-center gap-1.5">
            <span class="live-legend live-legend--pending"></span>{{ t('Not reached', 'لم تبدأ') }}
          </li>
        </ul>
      </div>

      @if (isLoading()) {
        <p class="py-16 text-center text-sm text-[var(--p-text-muted-color)]">
          {{ t('Loading…', 'جارٍ التحميل…') }}
        </p>
      } @else if (loadError()) {
        <p class="py-16 text-center text-sm text-red-600">
          {{ t('The workflow diagram could not be loaded.', 'تعذر تحميل مخطط سير العمل.') }}
        </p>
      } @else if (layoutNodes().length === 0) {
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
            @for (edge of graph()!.edges; track edge.fromNodeKey + '→' + edge.toNodeKey) {
              <path [attr.d]="edgePath(edge)" [attr.class]="edgeClass(edge)" fill="none" />
            }
            @for (n of layoutNodes(); track n.node.nodeKey) {
              @if (n.shape === 'circle') {
                <circle [attr.cx]="n.cx" [attr.cy]="n.cy" r="32" [attr.class]="nodeClass(n.node)" />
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
  private readonly api = inject(OperationsApiService);
  private readonly locale = inject(LocaleService);
  private readonly canvasRef = viewChild<ElementRef<HTMLElement>>('canvas');

  readonly instanceId = input.required<string>();

  protected readonly graph = signal<LiveGraph | null>(null);
  protected readonly isLoading = signal(true);
  protected readonly loadError = signal(false);
  protected readonly zoom = signal(1);
  protected readonly panX = signal(0);
  protected readonly panY = signal(0);

  private pollHandle: ReturnType<typeof setInterval> | null = null;
  private destroyed = false;
  private inFlight = false;
  private loadedFor: string | null = null;
  private panning: { startX: number; startY: number; origX: number; origY: number } | null = null;

  protected readonly layoutNodes = computed(() =>
    (this.graph()?.nodes ?? []).map((node) => this.toLayout(node)),
  );

  protected readonly layoutByKey = computed(
    () => new Map(this.layoutNodes().map((n) => [n.node.nodeKey, n])),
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

  protected readonly currentNode = computed(() => {
    const graph = this.graph();
    const nodes = this.layoutNodes();
    if (!graph || nodes.length === 0) return null;
    return (
      (graph.currentNodeKey
        ? nodes.find((n) => n.node.nodeKey === graph.currentNodeKey)
        : undefined) ??
      nodes.find((n) => n.node.runtimeStatus === 'Active') ??
      null
    );
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      this.stopPoll();
    });
    // The detail page switches between the root and its child executions in place.
    effect(() => {
      const id = this.instanceId();
      untracked(() => {
        if (id === this.loadedFor) return;
        this.loadedFor = id;
        this.stopPoll();
        this.graph.set(null);
        this.inFlight = false;
        this.load(id);
      });
    });
  }

  protected t(en: string, ar: string): string {
    return this.locale.t(en, ar);
  }

  protected label(node: LiveGraphNode): string {
    return node.name || node.nodeKey.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ');
  }

  protected edgePath(edge: LiveGraphEdge): string {
    const from = this.layoutByKey().get(edge.fromNodeKey);
    const to = this.layoutByKey().get(edge.toNodeKey);
    if (!from || !to) return '';
    const mx = (from.cx + to.cx) / 2;
    const my = (from.cy + to.cy) / 2;
    return `M ${from.cx} ${from.cy} Q ${mx} ${my} ${to.cx} ${to.cy}`;
  }

  protected edgeClass(edge: LiveGraphEdge): string {
    const from = this.paintedStatus(this.layoutByKey().get(edge.fromNodeKey)?.node);
    const to = this.paintedStatus(this.layoutByKey().get(edge.toNodeKey)?.node);
    if (from === 'Completed' && (to === 'Completed' || to === 'Active'))
      return 'live-edge live-edge--done';
    if (to === 'Failed' || from === 'Failed') return 'live-edge live-edge--failed';
    if (to === 'Active') return 'live-edge live-edge--active';
    return 'live-edge';
  }

  protected nodeClass(node: LiveGraphNode): string {
    return `live-node live-node--${this.paintedStatus(node).toLowerCase()}`;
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
    if (!canvas) {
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

  private paintedStatus(node: LiveGraphNode | undefined): LiveGraphRuntimeStatus {
    if (!node) return 'Pending';
    const graph = this.graph();
    if (
      graph?.instanceStatus === 'Running' &&
      graph.currentNodeKey &&
      node.nodeKey === graph.currentNodeKey &&
      node.runtimeStatus !== 'Failed'
    )
      return 'Active';
    return node.runtimeStatus;
  }

  private load(instanceId: string): void {
    if (!instanceId || this.destroyed || this.inFlight) return;
    this.inFlight = true;
    this.isLoading.set(this.graph() === null);
    this.loadError.set(false);
    this.api.graph(instanceId).subscribe({
      next: (graph) => {
        this.inFlight = false;
        if (this.destroyed || instanceId !== this.loadedFor) return;
        const first = this.graph() === null;
        this.graph.set(graph);
        this.isLoading.set(false);
        this.syncPoll(instanceId, graph.instanceStatus);
        if (first) requestAnimationFrame(() => this.fitView());
      },
      error: () => {
        this.inFlight = false;
        if (this.destroyed || instanceId !== this.loadedFor) return;
        this.loadError.set(true);
        this.isLoading.set(false);
        this.stopPoll();
      },
    });
  }

  private syncPoll(instanceId: string, status: string): void {
    this.stopPoll();
    if (status !== 'Running') return;
    this.pollHandle = setInterval(() => this.load(instanceId), 5000);
  }

  private stopPoll(): void {
    if (this.pollHandle) {
      clearInterval(this.pollHandle);
      this.pollHandle = null;
    }
  }

  private toLayout(node: LiveGraphNode): GraphLayoutNode {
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
