import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import {
  ApiError,
  InstanceDetail,
  InstanceFilter,
  LiveGraph,
  MainDataFields,
  OperationsEligibleTeam,
  OperationsMainData,
  OperationsInstanceRow,
  OperationsSummary,
  OperationsTaskAudience,
  OperationsTaskRow,
  OperationsWorkflow,
  OrgLocation,
  TaskFilter,
} from './operations.models';

@Injectable({ providedIn: 'root' })
export class OperationsApiService {
  private readonly http = inject(HttpClient);
  private readonly base = '/api/operations';

  dashboard(): Observable<OperationsSummary> {
    return this.http.get<OperationsSummary>(`${this.base}/dashboard`);
  }

  workflows(): Observable<OperationsWorkflow[]> {
    return this.http.get<OperationsWorkflow[]>(`${this.base}/workflows`);
  }

  instances(definitionId: string, filter: InstanceFilter): Observable<OperationsInstanceRow[]> {
    return this.http.get<OperationsInstanceRow[]>(
      `${this.base}/workflows/${definitionId}/instances`,
      { params: instanceParams(filter) },
    );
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
  ): Observable<string> {
    return this.http
      .post<{ instanceId: string }>(`${this.base}/workflows/${definitionId}/instances`, {
        requestId,
        location,
        ...cleanFields(fields),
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

  instance(id: string): Observable<InstanceDetail> {
    return this.http.get<InstanceDetail>(`${this.base}/instances/${id}`);
  }

  assignees(id: string): Observable<OperationsTaskAudience[]> {
    return this.http.get<OperationsTaskAudience[]>(`${this.base}/instances/${id}/assignees`);
  }

  graph(id: string): Observable<LiveGraph> {
    return this.http.get<LiveGraph>(`${this.base}/instances/${id}/graph`);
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

/** The query a workflow tab sends: only the filters in force. */
export function instanceParams(filter: InstanceFilter): HttpParams {
  let params = new HttpParams().set('status', filter.status);
  const set = (key: string, value: string | null | undefined) => {
    const text = value?.trim();
    if (text) params = params.set(key, text);
  };
  set('search', filter.search);
  if (filter.mine) params = params.set('mine', 'true');
  set('priority', filter.priority);
  set('departmentCode', filter.departmentCode);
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
  set('priority', filter.priority);
  set('departmentCode', filter.departmentCode);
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
