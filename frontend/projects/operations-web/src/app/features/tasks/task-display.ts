import { statusEntry, type Tone } from '@ops/core/api/status-catalog';
import type {
  BusinessStatus,
  OperationsCurrentStep,
  OperationsInstanceRow,
  OrgLocation,
  TaskOutcome,
  WorkspaceExecution,
  WorkspaceHistory,
} from '@ops/core/api/operations.models';

export type { Tone } from '@ops/core/api/status-catalog';

/** PrimeNG tag severities, as the management app colours its status tags. */
export type TagSeverity = 'success' | 'info' | 'warn' | 'danger' | 'secondary' | 'contrast';

/** The p-tag severity a catalog tone is drawn with. */
export function toneSeverity(tone: Tone): TagSeverity {
  return TONE_SEVERITY[tone];
}

const TONE_SEVERITY: Record<Tone, TagSeverity> = {
  blue: 'info',
  green: 'success',
  amber: 'warn',
  red: 'danger',
  slate: 'secondary',
  violet: 'contrast',
};

/** Label and colour of an instance, activity or task status. Unknown values are shown as they are. */
export function statusView(status: string, lang: 'en' | 'ar'): { label: string; tone: Tone } {
  const known = statusEntry('work', status);
  return known
    ? { label: lang === 'ar' ? known.nameAr : known.nameEn, tone: known.tone }
    : { label: status, tone: 'slate' };
}

/** The p-tag severity for a status, from the same tone as its label. */
export function statusSeverity(status: string): TagSeverity {
  return TONE_SEVERITY[statusEntry('work', status)?.tone ?? 'slate'];
}

/** Whether the API marks this status as one that never changes again. */
export function isTerminalStatus(status: string): boolean {
  return !!statusEntry('work', status)?.isTerminal;
}

/** Whether the API marks this status as a terminal one that finished the work. */
export function isSuccessStatus(status: string): boolean {
  return !!statusEntry('work', status)?.isSuccess;
}

/** Who holds an open step: nobody yet, a person, or a field team. */
export type AssignmentKind = 'unassigned' | 'assigned' | 'team';

export interface AssignmentState {
  kind: AssignmentKind;
  /** The tag text: Unassigned, Assigned or FT assigned. */
  label: string;
  severity: TagSeverity;
  /** The person ("You" for the viewer) or the team; empty when unassigned. */
  name: string;
}

/**
 * How an open step is held, as the grids show it. A person who took it wins over the team it was
 * handed to; the group or roles a step is merely offered to count as unassigned.
 */
export function assignmentState(
  step: Pick<OperationsCurrentStep, 'claimedByMe' | 'claimedByName' | 'assignedTeamName'>,
  lang: 'en' | 'ar',
): AssignmentState {
  const kind: AssignmentKind =
    step.claimedByMe || step.claimedByName
      ? 'assigned'
      : step.assignedTeamName
        ? 'team'
        : 'unassigned';
  const look = statusEntry('assignment', kind);
  const name =
    kind === 'assigned'
      ? step.claimedByMe
        ? lang === 'ar'
          ? 'أنت'
          : 'You'
        : (step.claimedByName ?? '')
      : kind === 'team'
        ? (step.assignedTeamName ?? '')
        : '';
  return {
    kind,
    label: look ? (lang === 'ar' ? look.nameAr : look.nameEn) : kind,
    severity: TONE_SEVERITY[look?.tone ?? 'slate'],
    name,
  };
}

/** The holder's name, for sorting the "Assigned to" column: the person or team, else empty. */
export function stepHolder(
  step: Pick<OperationsCurrentStep, 'claimedByMe' | 'claimedByName' | 'assignedTeamName'>,
  lang: 'en' | 'ar',
): string {
  return assignmentState(step, lang).name;
}

/** Whether a task is still waiting for a person: offered (Pending) or taken (Claimed). */
export function isOpenTask(status: string): boolean {
  return !!statusEntry('work', status)?.isOpen;
}

/** Whether the operator holds this task or may take it now. */
export function taskNeedsMe(
  task: Pick<OperationsCurrentStep, 'claimedByMe' | 'eligible' | 'status'>,
): boolean {
  return task.claimedByMe || (task.eligible && task.status === 'Pending');
}

/** Whether the operator may fill this task's form now: it has one, and they hold it or may take it. */
export function canFillTask(
  task: Pick<OperationsCurrentStep, 'claimedByMe' | 'eligible' | 'status' | 'hasForm'>,
): boolean {
  return !!task.hasForm && taskNeedsMe(task);
}

/** Whether the row has work the operator may pick up or already holds. */
export function needsMe(row: OperationsInstanceRow): boolean {
  return row.currentSteps.some(taskNeedsMe);
}

/**
 * The step a row is "at": an open task when there is one, otherwise the activity that is running
 * (a child workflow, a timer or an integration call), otherwise nothing.
 */
export function currentStepName(row: OperationsInstanceRow): string | null {
  return row.currentSteps[0]?.stepName ?? row.activeSteps[0] ?? null;
}

/** A calendar day as the API filters on it: the local date the person picked, `yyyy-MM-dd`. */
export function dayParam(date: Date | null): string | null {
  if (!date) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** The narrowest organization level a filter names, for the filter button's badge. */
export function narrowestCode(location: OrgLocation): string | null {
  return (
    location.operationAreaCode ??
    location.branchCode ??
    location.cbuCode ??
    location.clusterCode ??
    null
  );
}

export function locationText(location: OrgLocation): string {
  return (
    [location.clusterCode, location.cbuCode, location.branchCode ?? location.operationAreaCode]
      .filter((part): part is string => !!part)
      .join(' / ') || '—'
  );
}

/** Root first, then each child under the execution that started it. */
export function orderedExecutions(
  tree: WorkspaceExecution[],
): { execution: WorkspaceExecution; depth: number }[] {
  const byParent = new Map<string | null, WorkspaceExecution[]>();
  for (const run of tree) {
    const parent = tree.some((r) => r.id === run.parentInstanceId) ? run.parentInstanceId : null;
    byParent.set(parent, [...(byParent.get(parent) ?? []), run]);
  }
  const result: { execution: WorkspaceExecution; depth: number }[] = [];
  const visit = (parent: string | null, depth: number) => {
    for (const run of byParent.get(parent) ?? []) {
      result.push({ execution: run, depth });
      visit(run.id, depth + 1);
    }
  };
  visit(null, 0);
  return result;
}

const HISTORY: Record<string, { en: string; ar: string }> = {
  InstanceStarted: { en: 'Instance started', ar: 'بدأت النسخة' },
  InstanceCompleted: { en: 'Instance completed', ar: 'اكتملت النسخة' },
  InstanceCancelled: { en: 'Instance cancelled', ar: 'أُلغيت النسخة' },
  InstanceSuspended: { en: 'Instance suspended', ar: 'أُوقفت النسخة' },
  InstanceResumed: { en: 'Instance resumed', ar: 'استؤنفت النسخة' },
  InstanceFailed: { en: 'Instance failed', ar: 'فشلت النسخة' },
  ActivityStarted: { en: 'Step started', ar: 'بدأت الخطوة' },
  ActivityCompleted: { en: 'Step completed', ar: 'اكتملت الخطوة' },
  ActivityFailed: { en: 'Step failed', ar: 'فشلت الخطوة' },
  CandidateAssigned: { en: 'Task offered', ar: 'عُرضت المهمة' },
  WorkItemClaimed: { en: 'Task taken', ar: 'تم استلام المهمة' },
  WorkItemReleased: { en: 'Task released', ar: 'تم ترك المهمة' },
  WorkItemCompleted: { en: 'Task completed', ar: 'اكتملت المهمة' },
  WorkItemCancelled: { en: 'Task cancelled', ar: 'أُلغيت المهمة' },
  WorkItemReassigned: { en: 'Task reassigned', ar: 'أعيد إسناد المهمة' },
  WorkItemDelegated: { en: 'Task delegated', ar: 'فُوضت المهمة' },
  FormSubmitted: { en: 'Form submitted', ar: 'أُرسل النموذج' },
  CommentAdded: { en: 'Comment', ar: 'تعليق' },
  SlaBreached: { en: 'Deadline missed', ar: 'تجاوز الموعد' },
  EscalationApplied: { en: 'Escalated', ar: 'تم التصعيد' },
  IntegrationCompleted: { en: 'Integration completed', ar: 'اكتمل التكامل' },
  IntegrationFailed: { en: 'Integration failed', ar: 'فشل التكامل' },
  TimerFired: { en: 'Timer elapsed', ar: 'انتهى المؤقت' },
  InstanceUpdated: { en: 'Request details changed', ar: 'تم تعديل بيانات الطلب' },
  WorkItemAssignedToTeam: { en: 'Assigned to a team', ar: 'أُسندت إلى فريق' },
  WorkItemTeamCleared: { en: 'Returned to its pool', ar: 'أعيدت إلى مجموعتها' },
  // Business statuses the published workflow's rules set; the label is refined from the payload's level.
  BusinessStatusChanged: { en: 'Status changed', ar: 'تغيرت الحالة' },
  JoinStatusResolved: { en: 'Activity status changed', ar: 'تغيرت حالة النشاط' },
};

/** A business status in the reader's language; null when the workflow configures none. */
export function businessStatusName(
  status: BusinessStatus | null | undefined,
  lang: 'en' | 'ar',
): string | null {
  if (!status) return null;
  const name = lang === 'ar' ? status.nameAr || status.nameEn : status.nameEn || status.nameAr;
  return name || status.code;
}

/**
 * A business status worth showing beside the engine status: null when it only repeats it ("In progress"
 * next to "In Progress"), so a badge row never says the same thing twice.
 */
export function distinctStatusName(
  businessName: string | null | undefined,
  engineLabel: string,
): string | null {
  if (!businessName) return null;
  const norm = (s: string) => s.replace(/[\s_-]+/g, '').toLowerCase();
  return norm(businessName) === norm(engineLabel) ? null : businessName;
}

/** Every business status the tree mentions, by code, to name the codes a status event records. */
export function businessStatusesByCode(
  executions: readonly WorkspaceExecution[],
): Map<string, BusinessStatus> {
  const known = new Map<string, BusinessStatus>();
  const add = (status: BusinessStatus | null | undefined) => {
    if (status?.code && !known.has(status.code)) known.set(status.code, status);
  };
  for (const execution of executions) {
    add(execution.businessStatus);
    for (const activity of execution.activities) {
      add(activity.businessStatus);
      for (const step of activity.currentSteps ?? []) add(step.businessStatus);
    }
  }
  return known;
}

const STATUS_EVENTS = new Set([
  'BusinessStatusChanged',
  'BranchStatusProposed',
  'JoinStatusResolved',
]);

/** The runtime's business-status events: a change, a parallel branch's proposal, or a join's resolution. */
export function isStatusEvent(type: string): boolean {
  return STATUS_EVENTS.has(type);
}

function statusPayload(
  payloadJson: string | null,
): { previous?: unknown; current?: unknown; level?: unknown } | null {
  if (!payloadJson) return null;
  try {
    const payload = JSON.parse(payloadJson) as unknown;
    return payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Which status a status event moved: the field activity's, a Task Type's or a step's. */
export function statusEventLabel(
  type: string,
  payloadJson: string | null,
  lang: 'en' | 'ar',
): string {
  const t = (en: string, ar: string) => (lang === 'ar' ? ar : en);
  if (type === 'BranchStatusProposed') return t('Branch status proposed', 'اقتراح حالة الفرع');
  switch (statusPayload(payloadJson)?.level) {
    case 'TaskType':
      return t('Task type status changed', 'تغيرت حالة نوع المهمة');
    case 'Step':
      return t('Step status changed', 'تغيرت حالة الخطوة');
    default:
      return t('Activity status changed', 'تغيرت حالة النشاط');
  }
}

/** "Previous → current" for a status event, naming each code from the statuses the tree knows. */
export function statusChangeDetail(
  payloadJson: string | null,
  known: ReadonlyMap<string, BusinessStatus>,
  lang: 'en' | 'ar',
): string | null {
  const payload = statusPayload(payloadJson);
  if (!payload || !('current' in payload || 'previous' in payload)) return null;
  const name = (code: unknown) =>
    typeof code === 'string' && code
      ? (businessStatusName(known.get(code), lang) ?? code)
      : lang === 'ar'
        ? 'غير محددة'
        : 'Not set';
  return `${name(payload.previous)} → ${name(payload.current)}`;
}

/** Events an operator follows; engine bookkeeping (transitions, variables, notifications) is hidden by default. */
export function isKeyHistoryEvent(type: string): boolean {
  return type in HISTORY;
}

/** A readable name for a history event type, splitting unknown PascalCase types into words. */
export function historyLabel(type: string, lang: 'en' | 'ar'): string {
  const known = HISTORY[type];
  if (known) return lang === 'ar' ? known.ar : known.en;
  return type.replace(/([a-z])([A-Z])/g, '$1 $2');
}

/** The comment or outcome a history event recorded, if its payload carries one. */
export function historyDetail(payloadJson: string | null): string | null {
  if (!payloadJson) return null;
  try {
    const payload = JSON.parse(payloadJson) as Record<string, unknown>;
    const parts = [
      payload['outcome'] ?? payload['action'] ?? payload['outcomeKey'],
      payload['teamName'],
      payload['reason'],
      payload['comment'],
    ].filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
    return parts.length ? parts.join(' — ') : null;
  } catch {
    return null;
  }
}

export type TimelineTone = 'blue' | 'green' | 'indigo' | 'amber' | 'red' | 'slate';

/** One line of the request's timeline, ready to render. */
export interface TimelineEntry {
  event: WorkspaceHistory;
  label: string;
  /** The step (or, for a sub-workflow's own events, the sub-workflow) the event belongs to. */
  badge: string | null;
  detail: string | null;
  icon: string;
  tone: TimelineTone;
}

/** Marker colours; spelled out here so Tailwind emits them. */
export const TIMELINE_TONE_CLASS: Record<TimelineTone, string> = {
  blue: 'bg-blue-100 text-blue-600 dark:bg-blue-500/20 dark:text-blue-300',
  green: 'bg-emerald-100 text-emerald-600 dark:bg-emerald-500/20 dark:text-emerald-300',
  indigo: 'bg-indigo-100 text-indigo-600 dark:bg-indigo-500/20 dark:text-indigo-300',
  amber: 'bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300',
  red: 'bg-rose-100 text-rose-600 dark:bg-rose-500/20 dark:text-rose-300',
  slate: 'bg-slate-100 text-slate-500 dark:bg-slate-500/20 dark:text-slate-300',
};

const TIMELINE_LOOK: Record<string, [TimelineTone, string]> = {
  InstanceStarted: ['blue', 'pi-play'],
  InstanceResumed: ['blue', 'pi-play'],
  ActivityStarted: ['blue', 'pi-play'],
  CandidateAssigned: ['blue', 'pi-send'],
  InstanceCompleted: ['green', 'pi-check'],
  ActivityCompleted: ['green', 'pi-check'],
  WorkItemCompleted: ['green', 'pi-check'],
  IntegrationCompleted: ['green', 'pi-check'],
  FormSubmitted: ['indigo', 'pi-file-edit'],
  WorkItemClaimed: ['amber', 'pi-user'],
  WorkItemReleased: ['amber', 'pi-user-minus'],
  WorkItemReassigned: ['amber', 'pi-user'],
  WorkItemDelegated: ['amber', 'pi-user'],
  WorkItemAssignedToTeam: ['amber', 'pi-users'],
  WorkItemTeamCleared: ['amber', 'pi-users'],
  InstanceUpdated: ['amber', 'pi-pencil'],
  InstanceSuspended: ['amber', 'pi-pause'],
  BusinessStatusChanged: ['indigo', 'pi-flag'],
  JoinStatusResolved: ['indigo', 'pi-flag'],
  BranchStatusProposed: ['slate', 'pi-flag'],
  CommentAdded: ['slate', 'pi-comment'],
  InstanceCancelled: ['red', 'pi-times'],
  WorkItemCancelled: ['red', 'pi-times'],
  InstanceFailed: ['red', 'pi-exclamation-triangle'],
  ActivityFailed: ['red', 'pi-exclamation-triangle'],
  IntegrationFailed: ['red', 'pi-exclamation-triangle'],
  SlaBreached: ['red', 'pi-exclamation-triangle'],
  EscalationApplied: ['red', 'pi-exclamation-triangle'],
};

const SUB_WORKFLOW: Record<string, { en: string; ar: string }> = {
  InstanceStarted: { en: 'Sub-workflow started', ar: 'بدأ المسار الفرعي' },
  InstanceCompleted: { en: 'Sub-workflow completed', ar: 'اكتمل المسار الفرعي' },
  InstanceCancelled: { en: 'Sub-workflow cancelled', ar: 'أُلغي المسار الفرعي' },
  InstanceFailed: { en: 'Sub-workflow failed', ar: 'فشل المسار الفرعي' },
};

/** Events recorded by the same transition land within this window of each other. */
const SAME_MOMENT_MS = 5000;

/**
 * The request's timeline, newest first. The history mixes the request's events with its
 * sub-workflows', and one user action writes several engine events, so the key view (`showSystem`
 * off) keeps one line per thing that happened:
 * - a sub-workflow's own start is dropped (the parent's "Step started" already says it);
 * - "Step started" is dropped when the same step's "Task offered" was written with it;
 * - "Step completed" and "Form submitted" are dropped when the same step's "Task completed",
 *   which carries the outcome and comment, was written with them. A form submitted on an
 *   intermediate form step has no completion beside it and stays.
 * Instance events never show the start or end node's key; a sub-workflow's are named after it.
 */
export function timelineEntries(
  history: readonly WorkspaceHistory[],
  rootInstanceId: string,
  executions: readonly WorkspaceExecution[],
  lang: 'en' | 'ar',
  showSystem: boolean,
): TimelineEntry[] {
  const events = [...history].sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt));
  const nodeOf = new Map<string, string | null>();
  events.forEach((event, index) => nodeOf.set(event.id, resolveNode(events, index)));

  const near = (event: WorkspaceHistory, type: string) => {
    const node = nodeOf.get(event.id);
    const at = Date.parse(event.occurredAt);
    return events.some(
      (other) =>
        other.type === type &&
        other.instanceId === event.instanceId &&
        nodeOf.get(other.id) === node &&
        Math.abs(Date.parse(other.occurredAt) - at) <= SAME_MOMENT_MS,
    );
  };

  const shown = showSystem
    ? events
    : events.filter((event) => {
        if (!isKeyHistoryEvent(event.type)) return false;
        const child = event.instanceId !== rootInstanceId;
        if (event.type === 'InstanceStarted' && child) return false;
        if (!nodeOf.get(event.id)) return true;
        if (event.type === 'ActivityStarted') return !near(event, 'CandidateAssigned');
        if (event.type === 'ActivityCompleted' || event.type === 'FormSubmitted')
          return !near(event, 'WorkItemCompleted');
        return true;
      });

  const executionOf = (id: string) => executions.find((e) => e.id === id);
  const stepName = (instanceId: string, nodeKey: string) => {
    const own = executionOf(instanceId)?.activities.find((a) => a.nodeKey === nodeKey);
    if (own) return own.name;
    for (const execution of executions) {
      const activity = execution.activities.find((a) => a.nodeKey === nodeKey);
      if (activity) return activity.name;
    }
    return nodeKey;
  };
  const statuses = businessStatusesByCode(executions);

  return shown
    .map((event): TimelineEntry => {
      const child = event.instanceId !== rootInstanceId;
      const instanceEvent = event.type.startsWith('Instance');
      const sub = child && instanceEvent ? SUB_WORKFLOW[event.type] : undefined;
      const node = nodeOf.get(event.id);
      const [tone, icon] = TIMELINE_LOOK[event.type] ?? ['slate', 'pi-cog'];
      if (isStatusEvent(event.type))
        return {
          event,
          label: statusEventLabel(event.type, event.payloadJson, lang),
          badge: node ? stepName(event.instanceId, node) : null,
          detail: statusChangeDetail(event.payloadJson, statuses, lang),
          icon,
          tone,
        };
      return {
        event,
        label: sub ? (lang === 'ar' ? sub.ar : sub.en) : historyLabel(event.type, lang),
        badge: instanceEvent
          ? child
            ? (executionOf(event.instanceId)?.name ?? null)
            : null
          : node
            ? stepName(event.instanceId, node)
            : null,
        detail: historyDetail(event.payloadJson),
        icon,
        tone,
      };
    })
    .reverse();
}

/**
 * The step an event belongs to. Claims and releases are recorded without one; they take the step of
 * the same person's next event in the same instance that has one (their form or completion).
 */
function resolveNode(events: readonly WorkspaceHistory[], index: number): string | null {
  const event = events[index];
  if (event.nodeKey) return event.nodeKey;
  if (event.type !== 'WorkItemClaimed' && event.type !== 'WorkItemReleased') return null;
  for (let i = index + 1; i < events.length; i++) {
    const next = events[i];
    if (next.instanceId === event.instanceId && next.actorId === event.actorId && next.nodeKey)
      return next.nodeKey;
  }
  return null;
}

/** A new idempotency key per user intent; retries of the same intent reuse it. */
export function newRequestId(): string {
  return crypto.randomUUID();
}

/**
 * The outcome a form's single Submit sends: the step's default, else its first active outcome that is
 * not a rejection, else its first active one. The form's own routing then decides where the answers go.
 */
export function submitOutcome(outcomes: TaskOutcome[] | null | undefined): TaskOutcome | null {
  const active = (outcomes ?? [])
    .filter((o) => o.isActive)
    .sort((a, b) => a.sortOrder - b.sortOrder);
  return (
    active.find((o) => o.isDefault) ??
    active.find((o) => !/reject|return|decline|cancel/i.test(o.outcomeKey)) ??
    active[0] ??
    null
  );
}

/** A form answer as one line of text, for the earlier-steps summary. Media and maps say what they are. */
export function answerText(value: unknown, lang: 'en' | 'ar'): string {
  const t = (en: string, ar: string) => (lang === 'ar' ? ar : en);
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? t('Yes', 'نعم') : t('No', 'لا');
  if (value === 'yes' || value === 'no') return value === 'yes' ? t('Yes', 'نعم') : t('No', 'لا');
  if (Array.isArray(value)) {
    if (value.length && typeof value[0] === 'object' && value[0] && 'fileId' in value[0])
      return t(`${value.length} file(s)`, `${value.length} ملف`);
    return value.map((v) => answerText(v, lang)).join(', ');
  }
  if (typeof value === 'object') {
    const point = value as { lat?: unknown; lng?: unknown; address?: unknown };
    if (typeof point.lat === 'number' && typeof point.lng === 'number')
      return typeof point.address === 'string' && point.address
        ? point.address
        : `${point.lat.toFixed(5)}, ${point.lng.toFixed(5)}`;
    return JSON.stringify(value);
  }
  return String(value);
}

/** The answerable fields of a Form Engine schema, in order, with their labels (sections flattened). */
export function schemaFields(
  schemaJson: string | null | undefined,
): { key: string; labelEn: string; labelAr: string; type: string }[] {
  if (!schemaJson) return [];
  let schema: { elements?: unknown };
  try {
    schema = JSON.parse(schemaJson) as { elements?: unknown };
  } catch {
    return [];
  }
  const fields: { key: string; labelEn: string; labelAr: string; type: string }[] = [];
  const visit = (elements: unknown) => {
    if (!Array.isArray(elements)) return;
    for (const raw of elements as Record<string, unknown>[]) {
      if (raw['type'] === 'section') {
        visit(raw['elements']);
        continue;
      }
      const key = raw['data_name'];
      if (typeof key !== 'string' || !key) continue;
      fields.push({
        key,
        labelEn: String(raw['label_en'] ?? key),
        labelAr: String(raw['label_ar'] ?? raw['label_en'] ?? key),
        type: String(raw['type'] ?? ''),
      });
    }
  };
  visit(schema.elements);
  return fields;
}
