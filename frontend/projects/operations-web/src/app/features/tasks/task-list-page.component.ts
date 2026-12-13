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
import { DialogModule } from 'primeng/dialog';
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
  BulkTaskResult,
  InstancePriority,
  OperationsTaskRow,
  OperationsWorkflow,
  OrgLocation,
  RangePreset,
  TaskStatusFilter,
  TaskViewFilter,
} from '@ops/core/api/operations.models';
import { AuthStore } from '@ops/core/auth/auth.store';
import { PERMISSIONS, mayDo } from '@ops/core/auth/permissions';
import { LocaleService } from '@ops/core/i18n/locale.service';
import { ToastService } from '@ops/core/notifications/toast.service';
import { AssignTeamDialogComponent } from './assign-team-dialog.component';
import { MoreInfoDialogComponent } from './more-info-dialog.component';
import { FieldActivityDialogComponent } from './field-activity-dialog.component';
import { InstanceDetailDialogComponent } from './instance-detail-dialog.component';
import { EMPTY_LOCATION, PRIORITIES } from './instance-fields.component';
import { SavedViewTabsComponent } from './saved-view-tabs.component';
import {
  AssignmentState,
  TagSeverity,
  assignmentState,
  canFillTask,
  businessStatusName,
  distinctStatusName,
  dayParam,
  isOpenTask,
  isSuccessStatus,
  locationText,
  narrowestCode,
  newRequestId,
  statusSeverity,
  statusView,
  taskNeedsMe,
} from './task-display';
import { MoreInfoSource, hasTaskTypeMoreInfo } from './task-types';
import { DUE_PRESETS, parseDay, presetLabel, toTaskFilter } from './view-filter';

/** The most tasks one bulk team action takes; the server enforces the same limit. */
const MAX_BULK_TASKS = 100;

/** The "All" tab: open tasks of every workflow and type. */
const DEFAULT_FILTER: TaskViewFilter = { status: 'open' };

/** One grid row, with the values the columns show and sort on worked out once. */
interface TaskGridRow {
  task: OperationsTaskRow;
  reference: string;
  step: string;
  statusLabel: string;
  severity: TagSeverity;
  /** The step's business status, as the published workflow's rules set it; empty when none. */
  businessStatus: string;
  priority: InstancePriority;
  priorityLabel: string;
  prioritySeverity: TagSeverity;
  workflow: string;
  activityType: string;
  /** How an open task is held; null once it is finished (the column then shows who completed it). */
  assignment: AssignmentState | null;
  /** The holder's name (or the state when nobody holds it), for sorting and search. */
  holder: string;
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
    DialogModule,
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
    MoreInfoDialogComponent,
    SavedViewTabsComponent,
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
  private readonly activityTypes = signal<LookupItem[]>([]);
  /** The Step statuses the management application maintains, for the status filter. */
  private readonly businessStatuses = signal<LookupItem[]>([]);

  // What the caption shows; a select's change (or Apply) copies it into `applied`.
  protected search = '';
  protected status: TaskStatusFilter = 'open';
  protected workflowId: string | null = null;
  protected activityTypeCode: string | null = null;
  protected businessStatusCode: string | null = null;
  protected priority: InstancePriority | null = null;
  protected duePreset: RangePreset | null = null;
  protected dueFrom: Date | null = null;
  protected dueTo: Date | null = null;
  protected mine = false;
  protected readonly orgFilter = signal<OrgLocation>({ ...EMPTY_LOCATION });
  protected readonly orgFilterVisible = signal(false);
  protected readonly defaultFilter = DEFAULT_FILTER;
  protected readonly applied = signal<TaskViewFilter>(DEFAULT_FILTER);
  /** Counts what each saved tab selects, for its badge. */
  protected readonly countTabs = (filters: TaskViewFilter[]) =>
    this.api.taskCounts(filters.map((f) => toTaskFilter(f)));

  protected readonly detailVisible = signal(false);
  protected readonly detailId = signal<string | null>(null);
  protected readonly detailReference = signal<string | null>(null);
  protected readonly detailOpenForm = signal<'fill' | 'preview' | null>(null);
  protected readonly detailWorkItemId = signal<string | null>(null);
  /** Open the row's Task Type visit on its own rather than the whole request. */
  protected readonly detailTypeOfWorkItem = signal(false);
  protected readonly trackVisible = signal(false);
  protected readonly trackId = signal<string | null>(null);
  protected readonly trackReference = signal<string | null>(null);
  /** Bumped on every reload, so an open field-activity popup refreshes with the grid. */
  protected readonly refreshKey = signal(0);
  protected readonly assignVisible = signal(false);
  /** What the More Info dialog reads: the Task Type of the chosen task. */
  protected readonly moreInfoSource = signal<MoreInfoSource | null>(null);
  protected readonly moreInfoSubject = signal<string | null>(null);
  protected readonly moreInfoVisible = signal(false);
  protected readonly target = signal<TaskGridRow | null>(null);
  /** The tasks the assign dialog works on when it was opened for the selection. */
  protected readonly bulkIds = signal<string[]>([]);

  /** Rows ticked for a bulk team action; open tasks only, cleared whenever the grid reloads. */
  protected readonly selected = signal<TaskGridRow[]>([]);
  protected readonly selectable = (row: { data: TaskGridRow }) => row.data.open;
  /** Selected tasks a team holds: what "Return to pool" sends. */
  protected readonly selectedWithTeam = computed(() =>
    this.selected().filter((r) => !!r.task.assignedTeamId),
  );
  protected readonly returnConfirmVisible = signal(false);
  protected readonly bulkBusy = signal(false);
  /** Tasks the last bulk action could not change, with the reason, until dismissed. */
  protected readonly bulkFailures = signal<{ reference: string; step: string; error: string }[]>(
    [],
  );

  protected menuItems: MenuItem[] = [];
  protected contextRow: TaskGridRow | null = null;
  private readonly rowMenu = viewChild<Menu>('rowMenu');

  protected readonly canAssign = computed(() => mayDo(this.store, PERMISSIONS.assignTasks));
  /** More Info is read with ViewInstances; claim-only accounts are not offered it. */
  protected readonly canViewMoreInfo = computed(() => mayDo(this.store, PERMISSIONS.viewInstances));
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

  protected readonly dueOptions = computed(() =>
    DUE_PRESETS.map((p) => ({ label: presetLabel(p, this.locale.locale()), value: p })),
  );

  private readonly activityTypeNames = computed(
    () => new Map(this.activityTypes().map((a) => [a.code, this.locale.name(a.nameEn, a.nameAr)])),
  );

  private readonly workflowNames = computed(
    () => new Map(this.workflows().map((w) => [w.id, this.locale.name(w.name, w.nameAr)])),
  );

  protected readonly gridRows = computed<TaskGridRow[]>(() => {
    const lang = this.locale.locale();
    const types = this.activityTypeNames();
    const workflows = this.workflowNames();
    return this.rows().map((task) => {
      const priority = PRIORITIES.find((p) => p.value === task.priority) ?? PRIORITIES[1]!;
      const open = isOpenTask(task.status);
      const assignment = open ? assignmentState(task, lang) : null;
      return {
        task,
        reference: task.reference || '#' + task.rootInstanceId.slice(0, 8),
        step: task.stepName,
        statusLabel: statusView(task.status, lang).label,
        severity: statusSeverity(task.status),
        businessStatus:
          distinctStatusName(
            businessStatusName(task.businessStatus, lang),
            statusView(task.status, lang).label,
          ) ?? '',
        priority: priority.value,
        priorityLabel: lang === 'ar' ? priority.ar : priority.en,
        prioritySeverity: priority.severity as TagSeverity,
        workflow: workflows.get(task.definitionId) ?? task.workflowName,
        assignment,
        holder: assignment
          ? assignment.name || assignment.label
          : task.completedByName || task.claimedByName || '',
        activityType: task.activityTypeCode
          ? (types.get(task.activityTypeCode) ?? task.activityTypeCode)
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
    () => this.rows().filter((r) => isSuccessStatus(r.status)).length,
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
    this.lookups.listAll('FieldActivityType', { isActive: true }).subscribe({
      next: (items) => this.activityTypes.set(items),
      error: () => this.activityTypes.set([]),
    });
    this.lookups.listAll('StepStatus', { isActive: true }).subscribe({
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
      workflowId: this.workflowId,
      activityTypeCode: this.activityTypeCode,
      businessStatusCode: this.businessStatusCode,
      priority: this.priority,
      clusterCode: org.clusterCode,
      cbuCode: org.cbuCode,
      branchCode: org.branchCode,
      operationAreaCode: org.operationAreaCode,
      due: this.duePreset
        ? {
            preset: this.duePreset,
            from: this.duePreset === 'custom' ? dayParam(this.dueFrom) : null,
            to: this.duePreset === 'custom' ? dayParam(this.dueTo) : null,
          }
        : null,
    });
  }

  /** Puts a tab's filters in the caption and applies them. */
  protected showFilter(filter: TaskViewFilter): void {
    this.search = filter.search ?? '';
    this.status = filter.status ?? 'open';
    this.workflowId = filter.workflowId ?? null;
    this.activityTypeCode = filter.activityTypeCode ?? null;
    this.businessStatusCode = filter.businessStatusCode ?? null;
    this.priority = filter.priority ?? null;
    this.mine = !!filter.mine;
    this.duePreset = filter.due?.preset ?? null;
    this.dueFrom = parseDay(filter.due?.from);
    this.dueTo = parseDay(filter.due?.to);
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
      this.status !== 'open' ||
      !!this.search.trim() ||
      this.mine ||
      !!this.workflowId ||
      !!this.activityTypeCode ||
      !!this.businessStatusCode ||
      !!this.priority ||
      !!this.duePreset ||
      !!this.orgBadge()
    );
  }

  protected clearFilters(): void {
    this.showFilter(DEFAULT_FILTER);
  }

  protected onDuePresetChange(): void {
    if (this.duePreset !== 'custom') {
      this.dueFrom = null;
      this.dueTo = null;
    }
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
        label: this.t('Open task type', 'فتح نوع المهمة'),
        icon: 'pi pi-briefcase',
        command: () => this.openTask(task, null),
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
      {
        label: this.t('More Info', 'معلومات إضافية'),
        icon: 'pi pi-info-circle',
        visible: this.canViewMoreInfo() && hasTaskTypeMoreInfo(task),
        command: () => this.openMoreInfo(task),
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
          this.bulkIds.set([]);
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

  /**
   * Opens the Task Type visit owning the task on its own (the server resolves it from the task; a task the request
   * itself owns opens the whole request). An actionable task with a form opens straight on its own form; `null`
   * opens no form.
   */
  protected openTask(task: OperationsTaskRow, openForm?: 'fill' | 'preview' | null): void {
    this.detailId.set(task.rootInstanceId);
    this.detailReference.set(task.reference);
    this.detailOpenForm.set(
      openForm === undefined ? (canFillTask(task) ? 'fill' : null) : openForm,
    );
    this.detailWorkItemId.set(task.workItemId);
    this.detailTypeOfWorkItem.set(true);
    this.detailVisible.set(true);
  }

  /** Opens the More Info of the Task Type the task's step runs in. */
  protected openMoreInfo(task: OperationsTaskRow): void {
    this.moreInfoSource.set({ kind: 'task', workItemId: task.workItemId });
    this.moreInfoSubject.set(task.stepName);
    this.moreInfoVisible.set(true);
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

  /** Opens the assign dialog for every selected task. */
  protected assignSelected(): void {
    const ids = this.selected().map((r) => r.task.workItemId);
    if (!ids.length || this.tooMany(ids.length)) return;
    this.target.set(null);
    this.bulkIds.set(ids);
    this.bulkFailures.set([]);
    this.assignVisible.set(true);
  }

  protected onAssigned(results: BulkTaskResult[]): void {
    this.report(results, (n, total) =>
      total === 1
        ? this.t('Assigned to the team.', 'أُسندت إلى الفريق.')
        : this.t(
            `Assigned ${n} of ${total} tasks to the team.`,
            `أُسندت ${n} من ${total} مهام إلى الفريق.`,
          ),
    );
  }

  /** Returns the selected team-held tasks to their pools, after the confirmation. */
  protected returnSelectedToPool(): void {
    const rows = this.selectedWithTeam();
    if (!rows.length || this.bulkBusy() || this.tooMany(rows.length)) return;
    this.bulkBusy.set(true);
    this.bulkFailures.set([]);
    const items = rows.map((r) => ({ workItemId: r.task.workItemId, requestId: newRequestId() }));
    this.api.clearTeamBulk(items).subscribe({
      next: (results) => {
        this.bulkBusy.set(false);
        this.returnConfirmVisible.set(false);
        this.report(results, (n, total) =>
          this.t(
            `Returned ${n} of ${total} tasks to their pool.`,
            `أعيدت ${n} من ${total} مهام إلى مجموعتها.`,
          ),
        );
      },
      error: (e) => {
        this.bulkBusy.set(false);
        this.toast.error(
          apiErrorMessage(e, this.t('The tasks could not be returned.', 'تعذرت إعادة المهام.')),
        );
      },
    });
  }

  private tooMany(count: number): boolean {
    if (count <= MAX_BULK_TASKS) return false;
    this.toast.warn(
      this.t(
        `Select at most ${MAX_BULK_TASKS} tasks at a time (${count} are selected).`,
        `اختر ${MAX_BULK_TASKS} مهمة كحد أقصى في كل مرة (المختار ${count}).`,
      ),
    );
    return true;
  }

  protected clearSelection(): void {
    this.selected.set([]);
  }

  /** Toasts how many tasks changed, lists the ones that did not, and reloads the grid. */
  private report(
    results: BulkTaskResult[],
    message: (succeeded: number, total: number) => string,
  ): void {
    const rows = new Map(this.gridRows().map((r) => [r.task.workItemId, r]));
    const succeeded = results.filter((r) => r.succeeded).length;
    const failures = results
      .filter((r) => !r.succeeded)
      .map((r) => ({
        reference: rows.get(r.workItemId)?.reference ?? '#' + r.workItemId.slice(0, 8),
        step: rows.get(r.workItemId)?.step ?? '',
        error: r.error ?? this.t('The task could not be changed.', 'تعذر تعديل المهمة.'),
      }));
    this.bulkFailures.set(failures);
    if (succeeded) this.toast.success(message(succeeded, results.length));
    else this.toast.error(this.t('No task was changed.', 'لم تُعدَّل أي مهمة.'));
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

  private load(filter: TaskViewFilter): void {
    const token = ++this.loadToken;
    this.selected.set([]);
    this.loading.set(true);
    this.rowsError.set('');
    this.api.tasks(toTaskFilter(filter)).subscribe({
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
