import { HttpErrorResponse } from '@angular/common/http';
import type {
  MoreInfoField,
  OperationsTaskRow,
  TaskTypeMoreInfo,
  WorkspaceActivity,
  WorkspaceExecution,
} from '@ops/core/api/operations.models';
import { answerText, type TagSeverity } from './task-display';

type Lang = 'en' | 'ar';

/** One Task Type visit (a main activity) of a request, with the execution it runs in. */
export interface TaskTypeVisit {
  activity: WorkspaceActivity;
  execution: WorkspaceExecution;
  depth: number;
}

/**
 * The request's Task Type visits, current ones first, then the finished ones, then those not yet
 * started; otherwise in the order the tree lists them. Only `MainActivity` nodes are Task Types:
 * the published workflow decides which exist and what they carry.
 */
export function taskTypeVisits(
  executions: readonly { execution: WorkspaceExecution; depth: number }[],
): TaskTypeVisit[] {
  const visits = executions.flatMap(({ execution, depth }) =>
    execution.activities
      .filter((activity) => activity.type === 'MainActivity')
      .map((activity) => ({ activity, execution, depth })),
  );
  const rank = (visit: TaskTypeVisit) =>
    visit.activity.isCurrentTaskType ? 0 : visit.activity.status === 'Pending' ? 2 : 1;
  return visits
    .map((visit, index) => ({ visit, index }))
    .sort((a, b) => rank(a.visit) - rank(b.visit) || a.index - b.index)
    .map(({ visit }) => visit);
}

/** A More Info value as display text. The field's state wins over its value. */
export function moreInfoText(field: MoreInfoField, lang: Lang): string {
  const t = (en: string, ar: string) => (lang === 'ar' ? ar : en);
  switch (field.state) {
    case 'Restricted':
      return t('Restricted', 'صلاحية العرض مطلوبة');
    case 'Missing':
      return t('Waiting for source data', 'في انتظار بيانات المصدر');
    case 'Unavailable':
      return t('Unavailable', 'غير متوفر');
  }
  if (field.value === null || field.value === undefined || field.value === '')
    return t('No value', 'لا توجد قيمة');
  return answerText(field.value, lang);
}

/** True when every field has an authored grid position, so the six-column layout applies. */
export function moreInfoPlaced(fields: readonly MoreInfoField[]): boolean {
  return fields.length > 0 && fields.every((f) => !!f.placement);
}

/** More Info fields in the authored grid order (row, then column) when every field is placed. */
export function orderedMoreInfoFields(fields: readonly MoreInfoField[]): MoreInfoField[] {
  return moreInfoPlaced(fields)
    ? [...fields].sort(
        (a, b) => a.placement!.row - b.placement!.row || a.placement!.column - b.placement!.column,
      )
    : [...fields];
}

/**
 * Why a task's More Info could not be read. A 403 or 404 means the task is outside a Task Type, out
 * of the caller's coverage, or the account lacks ViewInstances: shown as unavailable, never as an
 * error, so nothing about the task is disclosed. Anything else may be retried.
 */
export function moreInfoLoadFailure(error: unknown): 'hidden' | 'error' {
  return error instanceof HttpErrorResponse && (error.status === 403 || error.status === 404)
    ? 'hidden'
    : 'error';
}

/** The label and tag colour of a Task Type visit as the More Info response reports it. */
export function taskTypeStateView(
  state: TaskTypeMoreInfo['state'],
  lang: Lang,
): { label: string; severity: TagSeverity } {
  const t = (en: string, ar: string) => (lang === 'ar' ? ar : en);
  switch (state) {
    case 'Active':
      return { label: t('Current', 'الحالي'), severity: 'info' };
    case 'Historical':
      return { label: t('Finished', 'منتهٍ'), severity: 'secondary' };
    case 'Unconfigured':
      return { label: t('Not configured', 'غير مُعدّ'), severity: 'warn' };
    default:
      return { label: t('Unavailable', 'غير متوفر'), severity: 'secondary' };
  }
}

/**
 * Whether a task can carry Task Type More Info: only steps inside a Task Type's sub-workflow do.
 * The request's own steps have none, so they are not offered it.
 */
export function hasTaskTypeMoreInfo(
  task: Pick<OperationsTaskRow, 'instanceId' | 'rootInstanceId'>,
): boolean {
  return task.instanceId !== task.rootInstanceId;
}

/** What a More Info dialog reads: one task's Task Type, or every Task Type of a field activity. */
export type MoreInfoSource =
  { kind: 'task'; workItemId: string } | { kind: 'instance'; instanceId: string };
