import { Clipboard } from '@angular/cdk/clipboard';
import { DatePipe } from '@angular/common';
import {
  Component,
  OnInit,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { MenuItem, PrimeTemplate } from 'primeng/api';
import { ButtonModule } from 'primeng/button';
import { Checkbox } from 'primeng/checkbox';
import { ContextMenu } from 'primeng/contextmenu';
import { DatePicker } from 'primeng/datepicker';
import { IconField } from 'primeng/iconfield';
import { InputIcon } from 'primeng/inputicon';
import { InputText } from 'primeng/inputtext';
import { Menu } from 'primeng/menu';
import { MessageModule } from 'primeng/message';
import { Select } from 'primeng/select';
import { TableModule } from 'primeng/table';
import { Tag } from 'primeng/tag';
import { LookupItem, LookupsService } from '@nwfm/core/lookups/lookups.service';
import { OrgFilterDialogComponent } from '@nwfm/shared/components/org-scope/org-filter-dialog.component';
import { OperationsApiService, apiErrorMessage } from '@ops/core/api/operations-api.service';
import {
  FieldActivityViewFilter,
  InstancePriority,
  InstanceStatusFilter,
  OperationsInstanceRow,
  OperationsTaskRow,
  OperationsWorkflow,
  OrgLocation,
  RangePreset,
} from '@ops/core/api/operations.models';
import { AuthStore } from '@ops/core/auth/auth.store';
import { PERMISSIONS, mayDo } from '@ops/core/auth/permissions';
import { LocaleService } from '@ops/core/i18n/locale.service';
import { ToastService } from '@ops/core/notifications/toast.service';
import { CancelInstanceDialogComponent } from './cancel-instance-dialog.component';
import { EditInstanceDialogComponent } from './edit-instance-dialog.component';
import { FieldActivityDialogComponent } from './field-activity-dialog.component';
import { InstanceDetailDialogComponent } from './instance-detail-dialog.component';
import { MoreInfoDialogComponent } from './more-info-dialog.component';
import type { MoreInfoSource } from './task-types';
import { EMPTY_LOCATION, PRIORITIES } from './instance-fields.component';
import { SavedViewTabsComponent } from './saved-view-tabs.component';
import { StartInstanceDialogComponent } from './start-instance-dialog.component';
import {
  AssignmentState,
  TagSeverity,
  assignmentState,
  canFillTask,
  currentStepName,
  dayParam,
  locationText,
  narrowestCode,
  needsMe,
  businessStatusName,
  isTerminalStatus,
  statusSeverity,
  statusView,
} from './task-display';
import { STARTED_PRESETS, parseDay, presetLabel, toInstanceFilter } from './view-filter';

/** One grid row, with the values the columns show and sort on worked out once. */
interface GridRow {
  row: OperationsInstanceRow;
  reference: string;
  statusLabel: string;
  severity: TagSeverity;
  /** The field activity's business status, as the workflow runtime last set it; empty when none. */
  businessStatus: string;
  /** The current step's Step status, as the workflow last set it; empty when none. */
  stepStatus: string;
  priority: InstancePriority;
  priorityLabel: string;
  prioritySeverity: TagSeverity;
  workflow: string;
  activityType: string;
  step: string;
  extraSteps: number;
  /** How the first open step is held; null when the request waits on no task. */
  assignment: AssignmentState | null;
  /** The holder's name (or the state when nobody holds it), for sorting and search. */
  holder: string;
  dueAt: string | null;
  overdue: boolean;
  startedAt: string;
  startedBy: string;
  location: string;
  needsMe: boolean;
  active: boolean;
}

/** The "All" tab: active field activities of every workflow and type. */
const DEFAULT_FILTER: FieldActivityViewFilter = { status: 'active' };

/**
 * Field activities: one grid of every request (a field activity) across the main workflows in coverage — the
 * management app's field-tasks grid for workflow requests. Above it, the operator's saved tabs; the filter bar sits
 * in the table caption, a row menu (right-click or ⋮) acts on a row, and the details open in a dialog.
 */
@Component({
  selector: 'ops-field-activities-page',
  standalone: true,
  imports: [
    FormsModule,
    DatePipe,
    PrimeTemplate,
    TableModule,
    Tag,
    ButtonModule,
    Checkbox,
    ContextMenu,
    DatePicker,
    IconField,
    InputIcon,
    InputText,
    Menu,
    MessageModule,
    Select,
    OrgFilterDialogComponent,
    StartInstanceDialogComponent,
    InstanceDetailDialogComponent,
    FieldActivityDialogComponent,
    MoreInfoDialogComponent,
    EditInstanceDialogComponent,
    CancelInstanceDialogComponent,
    SavedViewTabsComponent,
  ],
  templateUrl: './field-activities-page.component.html',
})
export class FieldActivitiesPageComponent implements OnInit {
  protected readonly locale = inject(LocaleService);
  private readonly api = inject(OperationsApiService);
  private readonly lookups = inject(LookupsService);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly store = inject(AuthStore);
  private readonly clipboard = inject(Clipboard);

  /** Bound from `?workflowId=` (dashboard links): the grid opens narrowed to that workflow. */
  readonly workflowId = input<string>();

  protected readonly workflows = signal<OperationsWorkflow[] | null>(null);
  protected readonly workflowsError = signal('');
  protected readonly rows = signal<OperationsInstanceRow[]>([]);
  protected readonly rowsError = signal('');
  protected readonly loading = signal(false);
  protected readonly starting = signal(false);
  private readonly activityTypes = signal<LookupItem[]>([]);
  /** The Activity statuses the management application maintains, for the status filter. */
  private readonly businessStatuses = signal<LookupItem[]>([]);

  // What the caption shows; Apply (or a select's change) copies it into `applied`.
  protected search = '';
  protected status: InstanceStatusFilter = 'active';
  protected priority: InstancePriority | null = null;
  protected workflowFilter: string | null = null;
  protected activityTypeCode: string | null = null;
  protected businessStatusCode: string | null = null;
  protected startedPreset: RangePreset | null = null;
  protected startedFrom: Date | null = null;
  protected startedTo: Date | null = null;
  protected mine = false;
  protected readonly orgFilter = signal<OrgLocation>({ ...EMPTY_LOCATION });
  protected readonly orgFilterVisible = signal(false);
  protected readonly defaultFilter = DEFAULT_FILTER;
  protected readonly applied = signal<FieldActivityViewFilter>(DEFAULT_FILTER);
  /** Counts what each saved tab selects, for its badge. */
  protected readonly countTabs = (filters: FieldActivityViewFilter[]) =>
    this.api.fieldActivityCounts(filters.map((f) => toInstanceFilter(f)));

  protected readonly detailVisible = signal(false);
  protected readonly detailId = signal<string | null>(null);
  protected readonly detailReference = signal<string | null>(null);
  protected readonly detailOpenForm = signal<'fill' | 'preview' | null>(null);
  /** A task picked in the tracker: its Task Type visit opens on its own, on that task's form. */
  protected readonly detailWorkItemId = signal<string | null>(null);
  protected readonly trackVisible = signal(false);
  protected readonly trackId = signal<string | null>(null);
  protected readonly trackReference = signal<string | null>(null);
  protected readonly editVisible = signal(false);
  protected readonly cancelVisible = signal(false);
  protected readonly target = signal<GridRow | null>(null);

  protected menuItems: MenuItem[] = [];
  protected contextRow: GridRow | null = null;
  private readonly rowMenu = viewChild<Menu>('rowMenu');

  protected readonly canManage = computed(() => mayDo(this.store, PERMISSIONS.manageInstances));
  /** More Info is read with ViewInstances; claim-only accounts are not offered it. */
  protected readonly canViewMoreInfo = computed(() => mayDo(this.store, PERMISSIONS.viewInstances));
  /** The field activity whose Task Types' More Info the dialog shows. */
  protected readonly moreInfoSource = signal<MoreInfoSource | null>(null);
  protected readonly moreInfoSubject = signal<string | null>(null);
  protected readonly moreInfoVisible = signal(false);

  /** The workflows a field activity can be created from: the account may start them. */
  protected readonly startable = computed(() => (this.workflows() ?? []).filter((w) => w.canStart));
  /** Creating a field activity needs the StartWorkflows permission; the server also reports it as `canStart`. */
  protected readonly canCreate = computed(
    () => mayDo(this.store, PERMISSIONS.startWorkflows) && this.startable().length > 0,
  );

  protected readonly orgBadge = computed(() => narrowestCode(this.orgFilter()));

  protected readonly statusOptions = computed(() => [
    { label: this.t('Active', 'النشطة'), value: 'active' },
    { label: this.t('Completed', 'المكتملة'), value: 'completed' },
    { label: this.t('Cancelled or failed', 'الملغاة أو الفاشلة'), value: 'closed' },
    { label: this.t('All', 'الكل'), value: 'all' },
  ]);

  protected readonly priorityOptions = computed(() =>
    PRIORITIES.map((p) => ({ label: this.t(p.en, p.ar), value: p.value })),
  );

  protected readonly workflowOptions = computed(() =>
    (this.workflows() ?? []).map((w) => ({
      label: this.locale.name(w.name, w.nameAr),
      value: w.id,
    })),
  );

  protected readonly businessStatusOptions = computed(() =>
    this.businessStatuses().map((s) => ({
      label: this.locale.name(s.nameEn, s.nameAr),
      value: s.code,
    })),
  );

  protected readonly activityTypeOptions = computed(() =>
    this.activityTypes().map((a) => ({
      label: `${this.locale.name(a.nameEn, a.nameAr)} (${a.code})`,
      value: a.code,
    })),
  );

  protected readonly startedOptions = computed(() =>
    STARTED_PRESETS.map((p) => ({ label: presetLabel(p, this.locale.locale()), value: p })),
  );

  protected readonly activityTypeSchemas = computed(
    () => new Map(this.activityTypes().map((a) => [a.code, a.parametersSchemaJson ?? null])),
  );

  protected readonly activityTypeNames = computed(
    () => new Map(this.activityTypes().map((a) => [a.code, this.locale.name(a.nameEn, a.nameAr)])),
  );

  private readonly workflowNames = computed(
    () => new Map((this.workflows() ?? []).map((w) => [w.id, this.locale.name(w.name, w.nameAr)])),
  );

  protected readonly gridRows = computed<GridRow[]>(() => {
    const lang = this.locale.locale();
    const types = this.activityTypeNames();
    const workflows = this.workflowNames();
    return this.rows().map((row) => {
      const first = row.currentSteps[0];
      const assignment = first ? assignmentState(first, lang) : null;
      const view = statusView(row.status, lang);
      const priority = PRIORITIES.find((p) => p.value === row.priority) ?? PRIORITIES[1]!;
      return {
        row,
        reference: row.reference || '#' + row.id.slice(0, 8),
        statusLabel: view.label,
        severity: statusSeverity(row.status),
        businessStatus: businessStatusName(row.businessStatus, lang) ?? '',
        priority: priority.value,
        priorityLabel: lang === 'ar' ? priority.ar : priority.en,
        prioritySeverity: priority.severity as TagSeverity,
        workflow: workflows.get(row.definitionId) ?? row.workflowName,
        activityType: row.activityTypeCode
          ? (types.get(row.activityTypeCode) ?? row.activityTypeCode)
          : '',
        step: currentStepName(row) ?? '',
        stepStatus: businessStatusName(first?.businessStatus, lang) ?? '',
        extraSteps: Math.max(0, row.currentSteps.length - 1),
        assignment,
        holder: assignment ? assignment.name || assignment.label : '',
        dueAt: first?.dueAt ?? null,
        overdue: row.currentSteps.some((s) => s.overdue),
        startedAt: row.startedAt,
        startedBy: row.startedByName ?? '',
        location: locationText(row.location),
        needsMe: needsMe(row),
        active: !isTerminalStatus(row.status),
      };
    });
  });

  private loadToken = 0;

  constructor() {
    // A dashboard link narrows the grid to one workflow.
    effect(() => {
      const workflowId = this.workflowId();
      if (!workflowId) return;
      untracked(() => this.showFilter({ ...DEFAULT_FILTER, workflowId }));
    });
    // Reload whenever the applied filters change.
    effect(() => {
      const filter = this.applied();
      untracked(() => this.load(filter));
    });
  }

  ngOnInit(): void {
    this.api.workflows().subscribe({
      next: (list) => this.workflows.set(list),
      error: (e) =>
        this.workflowsError.set(
          apiErrorMessage(e, this.t('Workflows could not be loaded.', 'تعذر تحميل مسارات العمل.')),
        ),
    });
    this.lookups.listAll('FieldActivityType', { isActive: true }).subscribe({
      next: (items) => this.activityTypes.set(items),
      error: () => this.activityTypes.set([]),
    });
    this.lookups.listAll('ActivityStatus', { isActive: true }).subscribe({
      next: (items) => this.businessStatuses.set(items),
      error: () => this.businessStatuses.set([]),
    });
  }

  protected t(en: string, ar: string): string {
    return this.locale.t(en, ar);
  }

  /** Copies what the caption shows into the query, which reloads the grid. */
  protected applyFilters(): void {
    const org = this.orgFilter();
    this.applied.set({
      status: this.status,
      search: this.search,
      mine: this.mine,
      priority: this.priority,
      workflowId: this.workflowFilter,
      activityTypeCode: this.activityTypeCode,
      businessStatusCode: this.businessStatusCode,
      clusterCode: org.clusterCode,
      cbuCode: org.cbuCode,
      branchCode: org.branchCode,
      operationAreaCode: org.operationAreaCode,
      started: this.startedPreset
        ? {
            preset: this.startedPreset,
            from: this.startedPreset === 'custom' ? dayParam(this.startedFrom) : null,
            to: this.startedPreset === 'custom' ? dayParam(this.startedTo) : null,
          }
        : null,
    });
  }

  /** Puts a tab's (or a link's) filters in the caption and applies them. */
  protected showFilter(filter: FieldActivityViewFilter): void {
    this.search = filter.search ?? '';
    this.status = filter.status ?? 'active';
    this.priority = filter.priority ?? null;
    this.workflowFilter = filter.workflowId ?? null;
    this.activityTypeCode = filter.activityTypeCode ?? null;
    this.businessStatusCode = filter.businessStatusCode ?? null;
    this.mine = !!filter.mine;
    this.startedPreset = filter.started?.preset ?? null;
    this.startedFrom = parseDay(filter.started?.from);
    this.startedTo = parseDay(filter.started?.to);
    this.orgFilter.set({
      clusterCode: filter.clusterCode ?? null,
      cbuCode: filter.cbuCode ?? null,
      branchCode: filter.branchCode ?? null,
      operationAreaCode: filter.operationAreaCode ?? null,
    });
    this.applyFilters();
  }

  protected hasFilters(): boolean {
    return (
      this.status !== 'active' ||
      !!this.search.trim() ||
      this.mine ||
      !!this.priority ||
      !!this.workflowFilter ||
      !!this.activityTypeCode ||
      !!this.businessStatusCode ||
      !!this.startedPreset ||
      !!this.orgBadge()
    );
  }

  protected clearFilters(): void {
    this.showFilter(DEFAULT_FILTER);
  }

  protected onStartedPresetChange(): void {
    if (this.startedPreset !== 'custom') {
      this.startedFrom = null;
      this.startedTo = null;
    }
    this.applyFilters();
  }

  protected onOrgFilterApplied(location: OrgLocation): void {
    this.orgFilter.set({ ...location });
    this.applyFilters();
  }

  /** Bumped on every reload, so an open field-activity popup refreshes with the grid. */
  protected readonly refreshKey = signal(0);

  protected reload(): void {
    this.refreshKey.update((k) => k + 1);
    this.load(this.applied());
  }

  protected toggleMenu(event: Event, item: GridRow): void {
    this.menuItems = this.buildMenu(item);
    this.rowMenu()?.toggle(event);
  }

  protected onContextMenu(event: { data?: GridRow }): void {
    if (event.data) this.menuItems = this.buildMenu(event.data);
  }

  /** The row's actions, shown when they apply and the account may take them. */
  /** Opens the More Info of every Task Type the field activity has started. */
  protected openMoreInfo(item: GridRow): void {
    this.moreInfoSource.set({ kind: 'instance', instanceId: item.row.id });
    this.moreInfoSubject.set(item.reference);
    this.moreInfoVisible.set(true);
  }

  protected buildMenu(item: GridRow): MenuItem[] {
    const editable = this.canManage() && item.active;
    return [
      {
        label: this.t('View details', 'عرض التفاصيل'),
        icon: 'pi pi-eye',
        command: () => this.openDetail(item),
      },
      {
        label: this.t('Track tasks', 'متابعة المهام'),
        icon: 'pi pi-list-check',
        command: () => this.track(item),
      },
      {
        label: this.t('More Info', 'معلومات إضافية'),
        icon: 'pi pi-info-circle',
        visible: this.canViewMoreInfo(),
        command: () => this.openMoreInfo(item),
      },
      {
        label: this.t('Open full page', 'فتح في صفحة كاملة'),
        icon: 'pi pi-external-link',
        command: () => this.router.navigate(['/instances', item.row.id]),
      },
      {
        label: this.t('Copy reference', 'نسخ المرجع'),
        icon: 'pi pi-copy',
        command: () => this.copyReference(item),
      },
      { separator: true, visible: this.canManage() },
      {
        label: this.t('Edit request', 'تعديل الطلب'),
        icon: 'pi pi-map-marker',
        visible: this.canManage(),
        disabled: !editable,
        command: () => this.openRowDialog(item, 'edit'),
      },
      {
        label: this.t('Cancel request', 'إلغاء الطلب'),
        icon: 'pi pi-ban',
        styleClass: 'text-red-600',
        visible: this.canManage(),
        disabled: !editable,
        command: () => this.openRowDialog(item, 'cancel'),
      },
    ];
  }

  protected openDetail(item: GridRow): void {
    this.detailId.set(item.row.id);
    this.detailReference.set(item.reference);
    this.detailOpenForm.set(null);
    this.detailWorkItemId.set(null);
    this.detailVisible.set(true);
  }

  /** Opens the field-activity popup: the request's tasks, open and done, to follow it as a whole. */
  protected track(item: GridRow): void {
    this.trackId.set(item.row.id);
    this.trackReference.set(item.reference);
    this.trackVisible.set(true);
  }

  /**
   * A task picked in the field-activity popup opens the Task Type visit owning it, on that task's own form; a task
   * the request itself owns opens the whole request.
   */
  protected openTaskFromTracker(task: OperationsTaskRow): void {
    this.detailId.set(task.rootInstanceId);
    this.detailReference.set(task.reference);
    this.detailOpenForm.set(canFillTask(task) ? 'fill' : null);
    this.detailWorkItemId.set(task.workItemId);
    this.detailVisible.set(true);
  }

  protected started(instanceId: string): void {
    this.starting.set(false);
    this.toast.success(this.t('Field activity created.', 'تم إنشاء النشاط الميداني.'));
    this.reload();
    this.detailId.set(instanceId);
    this.detailReference.set(null);
    this.detailOpenForm.set(null);
    this.detailWorkItemId.set(null);
    this.detailVisible.set(true);
  }

  protected changedFromRow(message: string): void {
    this.toast.success(message);
    this.reload();
  }

  private openRowDialog(item: GridRow, dialog: 'edit' | 'cancel'): void {
    this.target.set(item);
    if (dialog === 'edit') this.editVisible.set(true);
    else this.cancelVisible.set(true);
  }

  private copyReference(item: GridRow): void {
    if (this.clipboard.copy(item.reference))
      this.toast.success(this.t('Reference copied.', 'تم نسخ المرجع.'));
  }

  private load(filter: FieldActivityViewFilter): void {
    const token = ++this.loadToken;
    this.loading.set(true);
    this.rowsError.set('');
    this.api.fieldActivities(toInstanceFilter(filter)).subscribe({
      next: (rows) => {
        if (token !== this.loadToken) return;
        this.rows.set(rows);
        this.loading.set(false);
      },
      error: (e) => {
        if (token !== this.loadToken) return;
        this.loading.set(false);
        this.rows.set([]);
        this.rowsError.set(
          apiErrorMessage(
            e,
            this.t('Field activities could not be loaded.', 'تعذر تحميل الأنشطة الميدانية.'),
          ),
        );
      },
    });
  }
}
