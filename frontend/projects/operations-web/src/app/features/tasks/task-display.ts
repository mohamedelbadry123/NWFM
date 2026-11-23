import type {
  OperationsCurrentStep,
  TaskField,
  OperationsInstanceRow,
  OrgLocation,
  WorkspaceExecution,
} from '@ops/core/api/operations.models';

export type Tone = 'blue' | 'green' | 'amber' | 'red' | 'slate' | 'violet';

export const TONE_CLASSES: Record<Tone, string> = {
  blue: 'bg-primary-50 text-primary-700 dark:bg-primary-900/40 dark:text-primary-200',
  green: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-200',
  amber: 'bg-amber-50 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200',
  red: 'bg-red-50 text-red-700 dark:bg-red-900/40 dark:text-red-200',
  slate: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  violet: 'bg-violet-50 text-violet-700 dark:bg-violet-900/40 dark:text-violet-200',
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

/** Who a step waits on: the person holding it, else the group or roles it is offered to. */
export function stepHolder(step: OperationsCurrentStep, lang: 'en' | 'ar'): string {
  if (step.claimedByMe) return lang === 'ar' ? 'أنت' : 'You';
  if (step.claimedByName) return step.claimedByName;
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

/** Form Engine element types the operations app fills in itself, and the input each maps to. */
const FORM_TYPES: Record<string, TaskField['type']> = {
  text: 'text',
  barcode: 'text',
  memo: 'textarea',
  numeric: 'number',
  date: 'date',
  yes_no: 'yesno',
  single_choice: 'select',
};

/**
 * The fields of a step's Form Engine form, when every one is a simple type this app can fill.
 * Null when the schema is missing, unreadable or uses something richer (photos, signatures,
 * repeating sections), so the step falls back to the management application.
 */
export function formSchemaFields(schemaJson: string | null): TaskField[] | null {
  if (!schemaJson) return null;
  let schema: { elements?: unknown };
  try {
    schema = JSON.parse(schemaJson) as { elements?: unknown };
  } catch {
    return null;
  }
  const fields: TaskField[] = [];
  const visit = (elements: unknown): boolean => {
    if (!Array.isArray(elements)) return true;
    for (const raw of elements as Record<string, unknown>[]) {
      if (raw['type'] === 'section') {
        if (!visit(raw['elements'])) return false;
        continue;
      }
      const type = FORM_TYPES[String(raw['type'])];
      const key = raw['data_name'];
      if (!type || typeof key !== 'string' || !key) return false;
      const choices = Array.isArray(raw['choices'])
        ? (raw['choices'] as Record<string, unknown>[])
            .filter((c) => typeof c['value'] === 'string' && c['value'])
            .map((c) => ({
              value: c['value'] as string,
              labelEn: String(c['label_en'] ?? c['value']),
              labelAr: String(c['label_ar'] ?? c['label_en'] ?? c['value']),
            }))
        : undefined;
      fields.push({
        key,
        labelEn: String(raw['label_en'] ?? key),
        labelAr: String(raw['label_ar'] ?? raw['label_en'] ?? key),
        type,
        required: raw['required'] === true,
        options: choices?.map((c) => c.value) ?? null,
        choices,
      });
    }
    return true;
  };
  return visit(schema.elements) ? fields : null;
}
