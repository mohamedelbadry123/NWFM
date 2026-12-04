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
import { ProgressSpinner } from 'primeng/progressspinner';
import { Select } from 'primeng/select';
import { TableModule } from 'primeng/table';
import { Tab, TabList, Tabs } from 'primeng/tabs';
import { Tag } from 'primeng/tag';
import { LookupItem, LookupsService } from '@nwfm/core/lookups/lookups.service';
import { OrgFilterDialogComponent } from '@nwfm/shared/components/org-scope/org-filter-dialog.component';
import { OperationsApiService, apiErrorMessage } from '@ops/core/api/operations-api.service';
import {
  InstanceFilter,
  InstancePriority,
  InstanceStatusFilter,
  OperationsInstanceRow,
  OperationsTaskRow,
  OperationsWorkflow,
  OrgLocation,
} from '@ops/core/api/operations.models';
import { AuthStore } from '@ops/core/auth/auth.store';
import { PERMISSIONS, mayDo } from '@ops/core/auth/permissions';
import { LocaleService } from '@ops/core/i18n/locale.service';
import { ToastService } from '@ops/core/notifications/toast.service';
import { AssignTeamDialogComponent } from './assign-team-dialog.component';
import { CancelInstanceDialogComponent } from './cancel-instance-dialog.component';
import { EditInstanceDialogComponent } from './edit-instance-dialog.component';
import { FieldActivityDialogComponent } from './field-activity-dialog.component';
import { InstanceDetailDialogComponent } from './instance-detail-dialog.component';
import { EMPTY_LOCATION, PRIORITIES } from './instance-fields.component';
import { StartInstanceDialogComponent } from './start-instance-dialog.component';
import {
  TagSeverity,
  canFillTask,
  currentStepName,
  dayParam,
  locationText,
  narrowestCode,
  needsMe,
  newRequestId,
  statusSeverity,
  statusView,
  stepHolder,
} from './task-display';

/** One grid row, with the values the columns show and sort on worked out once. */
interface GridRow {
  row: OperationsInstanceRow;
  reference: string;
  statusLabel: string;
  severity: TagSeverity;
  priority: InstancePriority;
  priorityLabel: string;
  prioritySeverity: TagSeverity;
  department: string;
  step: string;
  extraSteps: number;
  holder: string;
  dueAt: string | null;
  overdue: boolean;
  startedAt: string;
  startedBy: string;
  location: string;
  needsMe: boolean;
  active: boolean;
}

const ACTIVE = ['Pending', 'Running', 'Suspended'];

/**
 * Field activities: one row per request (a field activity) — the management app's field-tasks grid for
 * workflow requests: one tab per published main workflow,
 * the filter bar in the table caption, a row menu (right-click or ⋮), and the details in a dialog.
 */
@Component({
  selector: 'ops-field-activities-page',
  standalone: true,
  imports: [
    FormsModule,
    DatePipe,
    PrimeTemplate,
    TableModule,
    Tabs,
    TabList,
    Tab,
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
    ProgressSpinner,
    Select,
    OrgFilterDialogComponent,
    StartInstanceDialogComponent,
    InstanceDetailDialogComponent,
    FieldActivityDialogComponent,
    EditInstanceDialogComponent,
    CancelInstanceDialogComponent,
    AssignTeamDialogComponent,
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

  /** Bound from the `field-activities/:workflowId` route; absent on `/field-activities`. */
  readonly workflowId = input<string>();

  protected readonly workflows = signal<OperationsWorkflow[] | null>(null);
  protected readonly workflowsError = signal('');
  protected readonly rows = signal<OperationsInstanceRow[]>([]);
  protected readonly rowsError = signal('');
  protected readonly loading = signal(false);
  protected readonly starting = signal(false);
  private readonly departments = signal<LookupItem[]>([]);

  // What the caption shows; Apply (or a select's change) copies it into `applied`.
  protected search = '';
  protected status: InstanceStatusFilter = 'active';
  protected priority: InstancePriority | null = null;
  protected departmentCode: string | null = null;
  protected startedFrom: Date | null = null;
  protected startedTo: Date | null = null;
  protected mine = false;
  protected readonly orgFilter = signal<OrgLocation>({ ...EMPTY_LOCATION });
  protected readonly orgFilterVisible = signal(false);
  private readonly applied = signal<InstanceFilter>({ status: 'active' });

  protected readonly detailVisible = signal(false);
  protected readonly detailId = signal<string | null>(null);
  protected readonly detailReference = signal<string | null>(null);
  protected readonly detailOpenForm = signal<'fill' | 'preview' | null>(null);
  protected readonly trackVisible = signal(false);
  protected readonly trackId = signal<string | null>(null);
  protected readonly trackReference = signal<string | null>(null);
  protected readonly editVisible = signal(false);
  protected readonly cancelVisible = signal(false);
  protected readonly assignVisible = signal(false);
  protected readonly target = signal<GridRow | null>(null);

  protected menuItems: MenuItem[] = [];
  protected contextRow: GridRow | null = null;
  private readonly rowMenu = viewChild<Menu>('rowMenu');

  protected readonly canManage = computed(() => mayDo(this.store, PERMISSIONS.manageInstances));
  protected readonly canAssign = computed(() => mayDo(this.store, PERMISSIONS.assignTasks));

  protected readonly selected = computed(() => {
    const list = this.workflows();
    if (!list?.length) return null;
    return list.find((w) => w.id === this.workflowId()) ?? list[0]!;
  });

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

  protected readonly departmentOptions = computed(() =>
    this.departments().map((d) => ({
      label: `${d.code} — ${this.locale.name(d.nameEn, d.nameAr)}`,
      value: d.code,
    })),
  );

  private readonly departmentNames = computed(
    () => new Map(this.departments().map((d) => [d.code, this.locale.name(d.nameEn, d.nameAr)])),
  );

  protected readonly gridRows = computed<GridRow[]>(() => {
    const lang = this.locale.locale();
    const names = this.departmentNames();
    return this.rows().map((row) => {
      const first = row.currentSteps[0];
      const view = statusView(row.status, lang);
      const priority = PRIORITIES.find((p) => p.value === row.priority) ?? PRIORITIES[1]!;
      return {
        row,
        reference: row.reference || '#' + row.id.slice(0, 8),
        statusLabel: view.label,
        severity: statusSeverity(row.status),
        priority: priority.value,
        priorityLabel: lang === 'ar' ? priority.ar : priority.en,
        prioritySeverity: priority.severity as TagSeverity,
        department: row.departmentCode ? (names.get(row.departmentCode) ?? row.departmentCode) : '',
        step: currentStepName(row) ?? '',
        extraSteps: Math.max(0, row.currentSteps.length - 1),
        holder: first ? stepHolder(first, lang) : '',
        dueAt: first?.dueAt ?? null,
        overdue: row.currentSteps.some((s) => s.overdue),
        startedAt: row.startedAt,
        startedBy: row.startedByName ?? '',
        location: locationText(row.location),
        needsMe: needsMe(row),
        active: ACTIVE.includes(row.status),
      };
    });
  });

  private loadToken = 0;

  constructor() {
    // Reload whenever the tab or the applied filters change.
    effect(() => {
      const workflow = this.selected();
      const filter = this.applied();
      if (!workflow) return;
      untracked(() => this.load(workflow.id, filter));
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
    this.lookups.listAll('Department', { isActive: true }).subscribe({
      next: (items) => this.departments.set(items),
      error: () => this.departments.set([]),
    });
  }

  protected t(en: string, ar: string): string {
    return this.locale.t(en, ar);
  }

  protected select(id: string | number | undefined): void {
    if (typeof id !== 'string' || !id || id === this.selected()?.id) return;
    this.router.navigate(['/field-activities', id], { replaceUrl: true });
  }

  /** Copies what the caption shows into the query, which reloads the grid. */
  protected applyFilters(): void {
    const org = this.orgFilter();
    this.applied.set({
      status: this.status,
      search: this.search,
      mine: this.mine,
      priority: this.priority,
      departmentCode: this.departmentCode,
      clusterCode: org.clusterCode,
      cbuCode: org.cbuCode,
      branchCode: org.branchCode,
      operationAreaCode: org.operationAreaCode,
      startedFrom: dayParam(this.startedFrom),
      startedTo: dayParam(this.startedTo),
    });
  }

  protected hasFilters(): boolean {
    return (
      this.status !== 'active' ||
      !!this.search.trim() ||
      this.mine ||
      !!this.priority ||
      !!this.departmentCode ||
      !!this.startedFrom ||
      !!this.startedTo ||
      !!this.orgBadge()
    );
  }

  protected clearFilters(): void {
    this.search = '';
    this.status = 'active';
    this.priority = null;
    this.departmentCode = null;
    this.startedFrom = null;
    this.startedTo = null;
    this.mine = false;
    this.orgFilter.set({ ...EMPTY_LOCATION });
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
    const workflow = this.selected();
    if (workflow) this.load(workflow.id, this.applied());
  }

  protected toggleMenu(event: Event, item: GridRow): void {
    this.menuItems = this.buildMenu(item);
    this.rowMenu()?.toggle(event);
  }

  protected onContextMenu(event: { data?: GridRow }): void {
    if (event.data) this.menuItems = this.buildMenu(event.data);
  }

  /** The row's actions, shown when they apply and the account may take them. */
  protected buildMenu(item: GridRow): MenuItem[] {
    const step = item.row.currentSteps[0];
    const formStep = item.row.currentSteps.find((s) => s.hasForm);
    const canFill = !!item.row.currentSteps.find(
      (s) => s.hasForm && (s.claimedByMe || (s.eligible && s.status === 'Pending')),
    );
    const editable = this.canManage() && item.active;
    const assignable = this.canAssign() && item.active && !!step;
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
        label: this.t('Open full page', 'فتح في صفحة كاملة'),
        icon: 'pi pi-external-link',
        command: () => this.router.navigate(['/instances', item.row.id]),
      },
      {
        label: this.t('Copy reference', 'نسخ المرجع'),
        icon: 'pi pi-copy',
        command: () => this.copyReference(item),
      },
      { separator: true },
      {
        label: this.t('Fill form', 'تعبئة النموذج'),
        icon: 'pi pi-pencil',
        visible: !!formStep,
        disabled: !canFill,
        command: () => this.openDetail(item, 'fill'),
      },
      {
        label: this.t('Preview form', 'معاينة النموذج'),
        icon: 'pi pi-file',
        visible: !!formStep,
        command: () => this.openDetail(item, 'preview'),
      },
      {
        label: this.t('Edit request', 'تعديل الطلب'),
        icon: 'pi pi-map-marker',
        visible: this.canManage(),
        disabled: !editable,
        command: () => this.openRowDialog(item, 'edit'),
      },
      { separator: true, visible: this.canAssign() },
      {
        label: this.t('Assign to team', 'إسناد إلى فريق'),
        icon: 'pi pi-users',
        visible: this.canAssign() && !step?.assignedTeamId,
        disabled: !assignable,
        command: () => this.openRowDialog(item, 'assign'),
      },
      {
        label: this.t('Return to pool', 'إعادة إلى المجموعة'),
        icon: 'pi pi-replay',
        visible: this.canAssign() && !!step?.assignedTeamId,
        command: () => this.clearTeam(item),
      },
      { separator: true, visible: this.canManage() },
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

  protected openDetail(item: GridRow, openForm: 'fill' | 'preview' | null = null): void {
    this.detailId.set(item.row.id);
    this.detailReference.set(item.reference);
    this.detailOpenForm.set(openForm);
    this.detailVisible.set(true);
  }

  /** Opens the field-activity popup: the request's tasks, open and done, to follow it as a whole. */
  protected track(item: GridRow): void {
    this.trackId.set(item.row.id);
    this.trackReference.set(item.reference);
    this.trackVisible.set(true);
  }

  /** A task picked in the field-activity popup opens in the details dialog, at the execution holding it. */
  protected openTaskFromTracker(task: OperationsTaskRow): void {
    this.detailId.set(task.rootInstanceId);
    this.detailReference.set(task.reference);
    this.detailOpenForm.set(canFillTask(task) ? 'fill' : null);
    this.detailVisible.set(true);
  }

  protected started(instanceId: string): void {
    this.starting.set(false);
    this.toast.success(this.t('Field activity started.', 'بدأ النشاط الميداني.'));
    this.reload();
    this.detailId.set(instanceId);
    this.detailReference.set(null);
    this.detailOpenForm.set(null);
    this.detailVisible.set(true);
  }

  protected changedFromRow(message: string): void {
    this.toast.success(message);
    this.reload();
  }

  private openRowDialog(item: GridRow, dialog: 'edit' | 'cancel' | 'assign'): void {
    this.target.set(item);
    if (dialog === 'edit') this.editVisible.set(true);
    else if (dialog === 'cancel') this.cancelVisible.set(true);
    else this.assignVisible.set(true);
  }

  private copyReference(item: GridRow): void {
    if (this.clipboard.copy(item.reference))
      this.toast.success(this.t('Reference copied.', 'تم نسخ المرجع.'));
  }

  private clearTeam(item: GridRow): void {
    const step = item.row.currentSteps.find((s) => s.assignedTeamId);
    if (!step) return;
    this.api.clearTeam(step.workItemId, newRequestId()).subscribe({
      next: () => this.changedFromRow(this.t('Returned to its pool.', 'أعيدت إلى مجموعتها.')),
      error: (e) =>
        this.toast.error(
          apiErrorMessage(e, this.t('The task could not be returned.', 'تعذرت إعادة المهمة.')),
        ),
    });
  }

  private load(definitionId: string, filter: InstanceFilter): void {
    const token = ++this.loadToken;
    this.loading.set(true);
    this.rowsError.set('');
    this.api.instances(definitionId, filter).subscribe({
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
