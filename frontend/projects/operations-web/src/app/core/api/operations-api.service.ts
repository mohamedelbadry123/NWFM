import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import {
  ActivityDetails,
  ActivityStep,
  ActivityTaskTypeSelector,
  ActivityTaskTypeView,
  ApiError,
  InstanceFilter,
  MainDataFields,
  OperationsEligibleTeam,
  BulkTaskItem,
  BulkTaskResult,
  OperationsMainData,
  OperationsInstanceRow,
  OperationsSummary,
  OperationsTaskRow,
  OperationsWorkflow,
  OrgLocation,
  SavedView,
  SavedViewPage,
  TaskFilter,
  TaskTypeMoreInfo,
} from './operations.models';

@Injectable({ providedIn: 'root' })
export class OperationsApiService {
  private readonly http = inject(HttpClient);
  private readonly base = '/api/operations';
  /** The workflow API's field activity reads, served in process by the operations host. */
  private readonly activities = '/api/workflow/activities';

  dashboard(): Observable<OperationsSummary> {
    return this.http.get<OperationsSummary>(`${this.base}/dashboard`);
  }

  workflows(): Observable<OperationsWorkflow[]> {
    return this.http.get<OperationsWorkflow[]>(`${this.base}/workflows`);
  }

  /** Field activities (root requests) across every main workflow in coverage, newest first. */
  fieldActivities(filter: InstanceFilter): Observable<OperationsInstanceRow[]> {
    return this.http.get<OperationsInstanceRow[]>(`${this.base}/instances`, {
      params: instanceParams(filter),
    });
  }

  /** How many field activities each filter matches (capped at the grid's row limit), in order. */
  fieldActivityCounts(filters: InstanceFilter[]): Observable<number[]> {
    return this.http.post<number[]>(`${this.base}/instances/counts`, filters.map(countBody));
  }

  /** How many tasks each filter matches (capped at the grid's row limit), in order. */
  taskCounts(filters: TaskFilter[]): Observable<number[]> {
    return this.http.post<number[]>(`${this.base}/tasks/counts`, filters.map(countBody));
  }

  savedViews<F>(page: SavedViewPage): Observable<SavedView<F>[]> {
    return this.http.get<SavedView<F>[]>(`${this.base}/views`, {
      params: new HttpParams().set('page', page),
    });
  }

  createView<F>(
    page: SavedViewPage,
    nameEn: string,
    nameAr: string | null,
    filter: F,
  ): Observable<SavedView<F>> {
    return this.http.post<SavedView<F>>(`${this.base}/views`, { page, nameEn, nameAr, filter });
  }

  renameView(id: string, nameEn: string, nameAr: string | null): Observable<void> {
    return this.http.put<void>(`${this.base}/views/${id}`, { nameEn, nameAr });
  }

  updateViewFilter<F>(id: string, filter: F): Observable<void> {
    return this.http.put<void>(`${this.base}/views/${id}/filter`, { filter });
  }

  reorderViews(page: SavedViewPage, ids: string[]): Observable<void> {
    return this.http.put<void>(`${this.base}/views/order`, { page, ids });
  }

  deleteView(id: string): Observable<void> {
    return this.http.delete<void>(`${this.base}/views/${id}`);
  }

  /** Tasks across every request in coverage, open and overdue first. */
  tasks(filter: TaskFilter): Observable<OperationsTaskRow[]> {
    return this.http.get<OperationsTaskRow[]>(`${this.base}/tasks`, { params: taskParams(filter) });
  }

  /** Every task of the field activity (request tree) the instance belongs to, in every status. */
  fieldActivityTasks(instanceId: string): Observable<OperationsTaskRow[]> {
    return this.http.get<OperationsTaskRow[]>(`${this.base}/instances/${instanceId}/tasks`);
  }

  /** The request ID makes a repeated submission (double click, retry) return the same instance. */
  start(
    definitionId: string,
    requestId: string,
    location: OrgLocation | null,
    fields: MainDataFields,
    parameters: Record<string, unknown> | null = null,
  ): Observable<string> {
    return this.http
      .post<{ instanceId: string }>(`${this.base}/workflows/${definitionId}/instances`, {
        requestId,
        location,
        ...cleanFields(fields),
        // What the activity type asks for besides the common fields; omitted when it asks for nothing.
        ...(parameters && Object.keys(parameters).length ? { parameters } : {}),
      })
      .pipe(map((r) => r.instanceId));
  }

  mainData(id: string): Observable<OperationsMainData> {
    return this.http.get<OperationsMainData>(`${this.base}/instances/${id}/main-data`);
  }

  /** Replaces every main-data field; the request ID makes a retried save a replay. */
  updateMainData(
    id: string,
    requestId: string,
    location: OrgLocation,
    fields: MainDataFields,
  ): Observable<void> {
    return this.http.put<void>(`${this.base}/instances/${id}`, {
      requestId,
      location,
      ...cleanFields(fields),
    });
  }

  cancel(id: string, requestId: string, reason: string): Observable<void> {
    return this.http.post<void>(`${this.base}/instances/${id}/cancel`, {
      requestId,
      reason: reason.trim(),
    });
  }

  eligibleTeams(workItemId: string): Observable<OperationsEligibleTeam[]> {
    return this.http.get<OperationsEligibleTeam[]>(
      `${this.base}/tasks/${workItemId}/eligible-teams`,
    );
  }

  assignTeam(
    workItemId: string,
    requestId: string,
    teamId: string,
    comment: string | null,
  ): Observable<void> {
    return this.http.post<void>(`${this.base}/tasks/${workItemId}/team`, {
      requestId,
      teamId,
      comment: comment?.trim() || null,
    });
  }

  clearTeam(workItemId: string, requestId: string): Observable<void> {
    return this.http.delete<void>(`${this.base}/tasks/${workItemId}/team`, {
      params: new HttpParams().set('requestId', requestId),
    });
  }

  /** Teams that may hold every listed task (a bulk selection). */
  eligibleTeamsFor(workItemIds: string[]): Observable<OperationsEligibleTeam[]> {
    return this.http.post<OperationsEligibleTeam[]>(`${this.base}/tasks/eligible-teams`, {
      workItemIds,
    });
  }

  /** Hands each task to the team; every task succeeds or fails on its own. */
  assignTeamBulk(
    items: BulkTaskItem[],
    teamId: string,
    comment: string | null,
  ): Observable<BulkTaskResult[]> {
    return this.http.post<BulkTaskResult[]>(`${this.base}/tasks/team/bulk`, {
      items,
      teamId,
      comment: comment?.trim() || null,
    });
  }

  /** Returns each task from its team to its pool; every task succeeds or fails on its own. */
  clearTeamBulk(items: BulkTaskItem[]): Observable<BulkTaskResult[]> {
    return this.http.post<BulkTaskResult[]>(`${this.base}/tasks/team/bulk-clear`, { items });
  }

  /**
   * The field activity in full: header, the main workflow map, every Task Type visit (completed, repeated and parallel
   * ones included) with its steps, tasks, forms and More Info, and the request's own steps. Only a root request ID.
   */
  activityDetails(rootInstanceId: string): Observable<ActivityDetails> {
    return this.http.get<ActivityDetails>(`${this.activities}/${rootInstanceId}`);
  }

  /**
   * One Task Type visit of the request on its own, in the same shape, with the header, map and current visits: by its
   * execution (`visitId`), or the visit owning a task of the request (`workItemId`, a grid row), which the server
   * resolves through the runs' parent links. A task the request itself owns answers 404 with
   * `Workflow.Activity.NoTaskType`.
   */
  taskTypeView(
    rootInstanceId: string,
    selector: ActivityTaskTypeSelector,
  ): Observable<ActivityTaskTypeView> {
    const params =
      'visitId' in selector
        ? new HttpParams().set('visitId', selector.visitId)
        : new HttpParams().set('workItemId', selector.workItemId);
    return this.http.get<ActivityTaskTypeView>(
      `${this.activities}/${rootInstanceId}/current-task-type`,
      { params },
    );
  }

  /**
   * One task's own step and form, by its work item ID (the grid's Fill form / Preview form). Not an activity read:
   * it carries no header and never fills the Task Type panel. Whether the caller may fill it comes with the task.
   */
  taskForm(workItemId: string): Observable<ActivityStep> {
    return this.http.get<ActivityStep>(`${this.base}/tasks/${workItemId}/form`);
  }

  /**
   * The More Info of the Task Type the task belongs to, read live for the caller. Answers 404 for a
   * task outside a Task Type, out of coverage, or for an account without ViewInstances.
   */
  taskMoreInfo(workItemId: string): Observable<TaskTypeMoreInfo> {
    return this.http.get<TaskTypeMoreInfo>(`${this.base}/tasks/${workItemId}/more-info`);
  }

  /** The More Info of every Task Type the field activity (root request) has started, oldest first. */
  instanceMoreInfo(instanceId: string): Observable<TaskTypeMoreInfo[]> {
    return this.http.get<TaskTypeMoreInfo[]>(`${this.base}/instances/${instanceId}/more-info`);
  }

  act(
    workItemId: string,
    body: {
      requestId: string;
      action: string;
      comment?: string | null;
      formValues?: Record<string, unknown> | null;
      formVisitId?: string | null;
    },
  ): Observable<void> {
    return this.http.post<void>(`${this.base}/tasks/${workItemId}/actions`, body);
  }

  comment(workItemId: string, requestId: string, comment: string): Observable<void> {
    return this.http.post<void>(`${this.base}/tasks/${workItemId}/comments`, {
      requestId,
      comment,
    });
  }
}

/** A count request's body: the filters in force, empty values left out. */
function countBody(filter: InstanceFilter | TaskFilter): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(filter).filter(([, value]) =>
      typeof value === 'string'
        ? value.trim() !== ''
        : value !== null && value !== undefined && value !== false,
    ),
  );
}

/** The query the Field activities grid sends: only the filters in force. */
export function instanceParams(filter: InstanceFilter): HttpParams {
  let params = new HttpParams().set('status', filter.status);
  const set = (key: string, value: string | null | undefined) => {
    const text = value?.trim();
    if (text) params = params.set(key, text);
  };
  set('search', filter.search);
  if (filter.mine) params = params.set('mine', 'true');
  set('priority', filter.priority);
  set('workflowId', filter.workflowId);
  set('activityTypeCode', filter.activityTypeCode);
  set('businessStatusCode', filter.businessStatusCode);
  set('clusterCode', filter.clusterCode);
  set('cbuCode', filter.cbuCode);
  set('branchCode', filter.branchCode);
  set('operationAreaCode', filter.operationAreaCode);
  set('startedFrom', filter.startedFrom);
  set('startedTo', filter.startedTo);
  return params;
}

/** The query the Tasks page sends: only the filters in force. */
export function taskParams(filter: TaskFilter): HttpParams {
  let params = new HttpParams().set('status', filter.status);
  const set = (key: string, value: string | null | undefined) => {
    const text = value?.trim();
    if (text) params = params.set(key, text);
  };
  set('search', filter.search);
  if (filter.mine) params = params.set('mine', 'true');
  set('workflowId', filter.workflowId);
  set('activityTypeCode', filter.activityTypeCode);
  set('businessStatusCode', filter.businessStatusCode);
  set('priority', filter.priority);
  set('clusterCode', filter.clusterCode);
  set('cbuCode', filter.cbuCode);
  set('branchCode', filter.branchCode);
  set('operationAreaCode', filter.operationAreaCode);
  set('dueFrom', filter.dueFrom);
  set('dueTo', filter.dueTo);
  return params;
}

function cleanFields(fields: MainDataFields): MainDataFields {
  const text = (value: string | null) => value?.trim() || null;
  return {
    ...fields,
    reference: text(fields.reference),
    departmentCode: text(fields.departmentCode),
    notes: text(fields.notes),
    address: text(fields.address),
  };
}

/** The server's message for a failed call, or the fallback when there is none to show. */
export function apiErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof HttpErrorResponse) {
    const body = error.error as ApiError | string | null;
    if (body && typeof body === 'object' && body.message) return body.message;
    if (error.status === 0) return fallback;
  }
  return fallback;
}
