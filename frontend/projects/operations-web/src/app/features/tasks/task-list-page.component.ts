import { DatePipe } from '@angular/common';
import {
  Component,
  OnInit,
  computed,
  effect,
  inject,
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
  InstancePriority,
  OperationsTaskRow,
  OperationsWorkflow,
  OrgLocation,
  TaskFilter,
  TaskStatusFilter,
} from '@ops/core/api/operations.models';
import { AuthStore } from '@ops/core/auth/auth.store';
import { PERMISSIONS, mayDo } from '@ops/core/auth/permissions';
import { LocaleService } from '@ops/core/i18n/locale.service';
import { ToastService } from '@ops/core/notifications/toast.service';
import { AssignTeamDialogComponent } from './assign-team-dialog.component';
import { FieldActivityDialogComponent } from './field-activity-dialog.component';
import { InstanceDetailDialogComponent } from './instance-detail-dialog.component';
import { EMPTY_LOCATION, PRIORITIES } from './instance-fields.component';
import {
  TagSeverity,
  canFillTask,
  dayParam,
  isOpenTask,
  locationText,
  narrowestCode,
  newRequestId,
  statusSeverity,
  statusView,
  stepHolder,
  taskNeedsMe,
} from './task-display';

/** One grid row, with the values the columns show and sort on worked out once. */
interface TaskGridRow {
  task: OperationsTaskRow;
  reference: string;
  step: string;
  statusLabel: string;
  severity: TagSeverity;
  priority: InstancePriority;
  priorityLabel: string;
  prioritySeverity: TagSeverity;
  workflow: string;
  holder: string;
  department: string;
  dueAt: string | null;
  createdAt: string;
  completedAt: string | null;
  location: string;
  needsMe: boolean;
  open: boolean;
}

/**
 * Tasks: one row per task (a step a person acts on) across every field activity in coverage, laid out
 * like the field-activities grid. A task opens in the request details; its field activity opens in a
 * resizable popup that lists every task of that activity.
 */
@Component({
  selector: 'ops-task-list-page',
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
    InstanceDetailDialogComponent,
    FieldActivityDialogComponent,
    AssignTeamDialogComponent,
  ],
  templateUrl: './task-list-page.component.html',
})
export class TaskListPageComponent implements OnInit {
  protected readonly locale = inject(LocaleService);
  private readonly api = inject(OperationsApiService);
  private readonly lookups = inject(LookupsService);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly store = inject(AuthStore);

  protected readonly rows = signal<OperationsTaskRow[]>([]);
  protected readonly rowsError = signal('');
  protected readonly loading = signal(false);
  private readonly workflows = signal<OperationsWorkflow[]>([]);
  private readonly departments = signal<LookupItem[]>([]);

  // What the caption shows; a select's change (or Apply) copies it into `applied`.
  protected search = '';
  protected status: TaskStatusFilter = 'open';
  protected workflowId: string | null = null;
  protected priority: InstancePriority | null = null;
  protected departmentCode: string | null = null;
  protected dueFrom: Date | null = null;
  protected dueTo: Date | null = null;
  protected mine = false;
  protected readonly orgFilter = signal<OrgLocation>({ ...EMPTY_LOCATION });
  protected readonly orgFilterVisible = signal(false);
  private readonly applied = signal<TaskFilter>({ status: 'open' });

  protected readonly detailVisible = signal(false);
  protected readonly detailId = signal<string | null>(null);
  protected readonly detailReference = signal<string | null>(null);
  protected readonly detailOpenForm = signal<'fill' | 'preview' | null>(null);
  protected readonly trackVisible = signal(false);
  protected readonly trackId = signal<string | null>(null);
  protected readonly trackReference = signal<string | null>(null);
  /** Bumped on every reload, so an open field-activity popup refreshes with the grid. */
  protected readonly refreshKey = signal(0);
  protected readonly assignVisible = signal(false);
  protected readonly target = signal<TaskGridRow | null>(null);

  protected menuItems: MenuItem[] = [];
  protected contextRow: TaskGridRow | null = null;
  private readonly rowMenu = viewChild<Menu>('rowMenu');

  protected readonly canAssign = computed(() => mayDo(this.store, PERMISSIONS.assignTasks));
  protected readonly orgBadge = computed(() => narrowestCode(this.orgFilter()));

  protected readonly statusOptions = computed(() => [
    { label: this.t('Open', 'المفتوحة'), value: 'open' },
    { label: this.t('Completed', 'المنجزة'), value: 'completed' },
    { label: this.t('All', 'الكل'), value: 'all' },
  ]);

  protected readonly workflowOptions = computed(() =>
    this.workflows().map((w) => ({ label: this.locale.name(w.name, w.nameAr), value: w.id })),
  );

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

  private readonly workflowNames = computed(
    () => new Map(this.workflows().map((w) => [w.id, this.locale.name(w.name, w.nameAr)])),
  );

  protected readonly gridRows = computed<TaskGridRow[]>(() => {
    const lang = this.locale.locale();
    const departments = this.departmentNames();
    const workflows = this.workflowNames();
    return this.rows().map((task) => {
      const priority = PRIORITIES.find((p) => p.value === task.priority) ?? PRIORITIES[1]!;
      const open = isOpenTask(task.status);
      return {
        task,
        reference: task.reference || '#' + task.rootInstanceId.slice(0, 8),
        step: task.stepName,
        statusLabel: statusView(task.status, lang).label,
        severity: statusSeverity(task.status),
        priority: priority.value,
        priorityLabel: lang === 'ar' ? priority.ar : priority.en,
        prioritySeverity: priority.severity as TagSeverity,
        workflow: workflows.get(task.definitionId) ?? task.workflowName,
        holder: open ? stepHolder(task, lang) : task.completedByName || task.claimedByName || '',
        department: task.departmentCode
          ? (departments.get(task.departmentCode) ?? task.departmentCode)
          : '',
        dueAt: task.dueAt,
        createdAt: task.createdAt,
        completedAt: task.completedAt,
        location: locationText(task.location),
        needsMe: open && taskNeedsMe(task),
        open,
      };
    });
  });

  protected readonly openCount = computed(
    () => this.rows().filter((r) => isOpenTask(r.status)).length,
  );
  protected readonly mineCount = computed(
    () => this.rows().filter((r) => isOpenTask(r.status) && taskNeedsMe(r)).length,
  );
  protected readonly overdueCount = computed(() => this.rows().filter((r) => r.overdue).length);
  protected readonly completedCount = computed(
    () => this.rows().filter((r) => r.status === 'Completed').length,
  );

  private loadToken = 0;

  constructor() {
    effect(() => {
      const filter = this.applied();
      untracked(() => this.load(filter));
    });
  }

  ngOnInit(): void {
    this.api.workflows().subscribe({
      next: (list) => this.workflows.set(list),
      error: () => this.workflows.set([]),
    });
    this.lookups.listAll('Department', { isActive: true }).subscribe({
      next: (items) => this.departments.set(items),
      error: () => this.departments.set([]),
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
      workflowId: this.workflowId,
      priority: this.priority,
      departmentCode: this.departmentCode,
      clusterCode: org.clusterCode,
      cbuCode: org.cbuCode,
      branchCode: org.branchCode,
      operationAreaCode: org.operationAreaCode,
      dueFrom: dayParam(this.dueFrom),
      dueTo: dayParam(this.dueTo),
    });
  }

  protected hasFilters(): boolean {
    return (
      this.status !== 'open' ||
      !!this.search.trim() ||
      this.mine ||
      !!this.workflowId ||
      !!this.priority ||
      !!this.departmentCode ||
      !!this.dueFrom ||
      !!this.dueTo ||
      !!this.orgBadge()
    );
  }

  protected clearFilters(): void {
    this.search = '';
    this.status = 'open';
    this.workflowId = null;
    this.priority = null;
    this.departmentCode = null;
    this.dueFrom = null;
    this.dueTo = null;
    this.mine = false;
    this.orgFilter.set({ ...EMPTY_LOCATION });
    this.applyFilters();
  }

  protected onOrgFilterApplied(location: OrgLocation): void {
    this.orgFilter.set({ ...location });
    this.applyFilters();
  }

  protected reload(): void {
    this.refreshKey.update((k) => k + 1);
    this.load(this.applied());
  }

  protected toggleMenu(event: Event, item: TaskGridRow): void {
    this.menuItems = this.buildMenu(item);
    this.rowMenu()?.toggle(event);
  }

  protected onContextMenu(event: { data?: TaskGridRow }): void {
    if (event.data) this.menuItems = this.buildMenu(event.data);
  }

  /** The row's actions, shown when they apply and the account may take them. */
  protected buildMenu(item: TaskGridRow): MenuItem[] {
    const task = item.task;
    const assignable = this.canAssign() && item.open;
    return [
      {
        label: this.t('Open task', 'فتح المهمة'),
        icon: 'pi pi-eye',
        command: () => this.openTask(task),
      },
      {
        label: this.t('Open field activity', 'فتح النشاط الميداني'),
        icon: 'pi pi-list-check',
        command: () => this.openFieldActivity(task),
      },
      {
        label: this.t('Open full page', 'فتح في صفحة كاملة'),
        icon: 'pi pi-external-link',
        command: () => this.router.navigate(['/instances', task.rootInstanceId]),
      },
      { separator: true, visible: task.hasForm },
      {
        label: this.t('Fill form', 'تعبئة النموذج'),
        icon: 'pi pi-pencil',
        visible: task.hasForm,
        disabled: !canFillTask(task),
        command: () => this.openTask(task, 'fill'),
      },
      {
        label: this.t('Preview form', 'معاينة النموذج'),
        icon: 'pi pi-file',
        visible: task.hasForm,
        command: () => this.openTask(task, 'preview'),
      },
      { separator: true, visible: this.canAssign() },
      {
        label: this.t('Assign to team', 'إسناد إلى فريق'),
        icon: 'pi pi-users',
        visible: this.canAssign() && !task.assignedTeamId,
        disabled: !assignable,
        command: () => {
          this.target.set(item);
          this.assignVisible.set(true);
        },
      },
      {
        label: this.t('Return to pool', 'إعادة إلى المجموعة'),
        icon: 'pi pi-replay',
        visible: this.canAssign() && !!task.assignedTeamId && item.open,
        command: () => this.clearTeam(task),
      },
    ];
  }

  /** Opens the task in the request details; an actionable task with a form opens straight on it. */
  protected openTask(task: OperationsTaskRow, openForm?: 'fill' | 'preview'): void {
    this.detailId.set(task.rootInstanceId);
    this.detailReference.set(task.reference);
    this.detailOpenForm.set(openForm ?? (canFillTask(task) ? 'fill' : null));
    this.detailVisible.set(true);
  }

  protected openFieldActivity(task: OperationsTaskRow): void {
    this.trackId.set(task.rootInstanceId);
    this.trackReference.set(task.reference);
    this.trackVisible.set(true);
  }

  protected changed(message: string): void {
    this.toast.success(message);
    this.reload();
  }

  private clearTeam(task: OperationsTaskRow): void {
    this.api.clearTeam(task.workItemId, newRequestId()).subscribe({
      next: () => this.changed(this.t('Returned to its pool.', 'أعيدت إلى مجموعتها.')),
      error: (e) =>
        this.toast.error(
          apiErrorMessage(e, this.t('The task could not be returned.', 'تعذرت إعادة المهمة.')),
        ),
    });
  }

  private load(filter: TaskFilter): void {
    const token = ++this.loadToken;
    this.loading.set(true);
    this.rowsError.set('');
    this.api.tasks(filter).subscribe({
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
          apiErrorMessage(e, this.t('Tasks could not be loaded.', 'تعذر تحميل المهام.')),
        );
      },
    });
  }
}
