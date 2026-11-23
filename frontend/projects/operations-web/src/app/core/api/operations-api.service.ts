import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import {
  ApiError,
  InstanceDetail,
  InstanceStatusFilter,
  LiveGraph,
  OperationsInstanceRow,
  OperationsSummary,
  OperationsTaskAudience,
  OperationsWorkflow,
  OrgLocation,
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

  instances(
    definitionId: string,
    filter: { status: InstanceStatusFilter; search?: string; mine?: boolean },
  ): Observable<OperationsInstanceRow[]> {
    let params = new HttpParams().set('status', filter.status);
    if (filter.search?.trim()) params = params.set('search', filter.search.trim());
    if (filter.mine) params = params.set('mine', 'true');
    return this.http.get<OperationsInstanceRow[]>(
      `${this.base}/workflows/${definitionId}/instances`,
      { params },
    );
  }

  /** The request ID makes a repeated submission (double click, retry) return the same instance. */
  start(
    definitionId: string,
    requestId: string,
    reference: string | null,
    location: OrgLocation | null,
  ): Observable<string> {
    return this.http
      .post<{ instanceId: string }>(`${this.base}/workflows/${definitionId}/instances`, {
        requestId,
        reference: reference?.trim() || null,
        location,
      })
      .pipe(map((r) => r.instanceId));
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

/** The server's message for a failed call, or the fallback when there is none to show. */
export function apiErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof HttpErrorResponse) {
    const body = error.error as ApiError | string | null;
    if (body && typeof body === 'object' && body.message) return body.message;
    if (error.status === 0) return fallback;
  }
  return fallback;
}
