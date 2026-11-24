import type {
  OperationsCurrentStep,
  OperationsInstanceRow,
  OrgLocation,
  TaskOutcome,
  WorkspaceExecution,
} from '@ops/core/api/operations.models';

export type Tone = 'blue' | 'green' | 'amber' | 'red' | 'slate' | 'violet';

/** PrimeNG tag severities, as the management app colours its status tags. */
export type TagSeverity = 'success' | 'info' | 'warn' | 'danger' | 'secondary' | 'contrast';

const TONE_SEVERITY: Record<Tone, TagSeverity> = {
  blue: 'info',
  green: 'success',
  amber: 'warn',
  red: 'danger',
  slate: 'secondary',
  violet: 'contrast',
};

const STATUS: Record<string, { en: string; ar: string; tone: Tone }> = {
  Pending: { en: 'Pending', ar: 'قيد الانتظار', tone: 'amber' },
  Running: { en: 'In progress', ar: 'قيد التنفيذ', tone: 'blue' },
  Suspended: { en: 'Suspended', ar: 'موقوف', tone: 'amber' },
  Completed: { en: 'Completed', ar: 'مكتمل', tone: 'green' },
  Cancelled: { en: 'Cancelled', ar: 'ملغي', tone: 'slate' },
  Failed: { en: 'Failed', ar: 'فشل', tone: 'red' },
  Active: { en: 'Active', ar: 'نشط', tone: 'violet' },
  Claimed: { en: 'In hand', ar: 'قيد العمل', tone: 'violet' },
  Skipped: { en: 'Skipped', ar: 'تم التخطي', tone: 'slate' },
  Preparing: { en: 'Preparing', ar: 'قيد التجهيز', tone: 'slate' },
};

/** Label and colour of an instance, activity or task status. Unknown values are shown as they are. */
export function statusView(status: string, lang: 'en' | 'ar'): { label: string; tone: Tone } {
  const known = STATUS[status];
  return known
    ? { label: lang === 'ar' ? known.ar : known.en, tone: known.tone }
    : { label: status, tone: 'slate' };
}

/** The p-tag severity for a status, from the same tone as its label. */
export function statusSeverity(status: string): TagSeverity {
  return TONE_SEVERITY[STATUS[status]?.tone ?? 'slate'];
}

/** Who a step waits on: the person holding it, else the group or roles it is offered to. */
export function stepHolder(step: OperationsCurrentStep, lang: 'en' | 'ar'): string {
  if (step.claimedByMe) return lang === 'ar' ? 'أنت' : 'You';
  if (step.claimedByName) return step.claimedByName;
  if (step.assignedTeamName) return step.assignedTeamName;
  if (step.assignedGroup) return step.assignedGroup;
  return lang === 'ar' ? 'غير محدد' : 'Unassigned';
}

/** Whether the row has work the operator may pick up or already holds. */
export function needsMe(row: OperationsInstanceRow): boolean {
  return row.currentSteps.some((s) => s.claimedByMe || (s.eligible && s.status === 'Pending'));
}

/**
 * The step a row is "at": an open task when there is one, otherwise the activity that is running
 * (a child workflow, a timer or an integration call), otherwise nothing.
 */
export function currentStepName(row: OperationsInstanceRow): string | null {
  return row.currentSteps[0]?.stepName ?? row.activeSteps[0] ?? null;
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
};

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
