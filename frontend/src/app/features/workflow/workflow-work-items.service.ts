import type { WorkflowSelectedForm } from './workspace/workflow-selected-form.component';
import type { ActivityFormStep, ActivityFormVisit } from './workspace/workflow-form-routing.types';
import type { StepMappingSnapshot } from './mapping/mapping.models';
import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';
import { ApiConfiguration } from '@shared/models/api-configuration';
import { apiWorkflowWorkItemsMyGet } from '@shared/models/fn/work-items/api-workflow-work-items-my-get';
import { apiWorkflowWorkItemsWorkItemIdGet } from '@shared/models/fn/work-items/api-workflow-work-items-work-item-id-get';
import { apiWorkflowWorkItemsWorkItemIdClaimPost } from '@shared/models/fn/work-items/api-workflow-work-items-work-item-id-claim-post';
import { apiWorkflowWorkItemsWorkItemIdReleasePost } from '@shared/models/fn/work-items/api-workflow-work-items-work-item-id-release-post';
import { apiWorkflowWorkItemsGroupGroupIdGet } from '@shared/models/fn/work-items/api-workflow-work-items-group-group-id-get';
import type { WorkItemDto } from '@shared/models/models/Workflow/Application/DTOs/work-item-dto';
import type {
  CompleteWorkItemPayload,
  WorkflowWorkItemExtras,
} from '@core/models/workflow-ops.models';

/** Preparing is a server status the generated enum predates: the Step's mapped values are still being prepared. */
export type WorkflowWorkItemStatus = NonNullable<WorkItemDto['status']> | 'Preparing';
export type WorkflowWorkItemView = Omit<WorkItemDto, 'status'> &
  WorkflowWorkItemExtras & {
    status?: WorkflowWorkItemStatus;
    /** Completed/Preparing values the Step mapped into its form; see StepMappingSnapshot. */
    mappingSnapshot?: StepMappingSnapshot | null;
    instructionsEn?: string;
    instructionsAr?: string;
    formFields?: {
      key: string;
      labelEn: string;
      labelAr: string;
      type: string;
      required: boolean;
      options?: string[];
    }[];
    selectedForm?: WorkflowSelectedForm;
    formValues?: Record<string, unknown>;
    formVisitId?: string;
    activeFormStepId?: string;
    formSteps?: ActivityFormStep[];
    formHistory?: ActivityFormVisit[];
  };

@Injectable({ providedIn: 'root' })
export class WorkflowWorkItemsService {
  private readonly http = inject(HttpClient);
  private readonly config = inject(ApiConfiguration);

  getMyWorkItems(): Observable<WorkflowWorkItemView[]> {
    return apiWorkflowWorkItemsMyGet(this.http, this.config.rootUrl).pipe(
      map((r) => (r.body as WorkflowWorkItemView[]) ?? []),
    );
  }

  getAvailable(): Observable<WorkflowWorkItemView[]> {
    return this.http.get<WorkflowWorkItemView[]>(
      `${this.config.rootUrl}/api/workflow/work-items/available`,
    );
  }

  getOverdue(): Observable<WorkflowWorkItemView[]> {
    return this.http.get<WorkflowWorkItemView[]>(
      `${this.config.rootUrl}/api/workflow/work-items/overdue`,
    );
  }

  getById(workItemId: string): Observable<WorkflowWorkItemView> {
    return apiWorkflowWorkItemsWorkItemIdGet(this.http, this.config.rootUrl, { workItemId }).pipe(
      map((r) => r.body as WorkflowWorkItemView),
    );
  }

  moreInfo(workItemId: string) {
    return this.http.get<import('./more-info/more-info.models').MoreInfoSnapshot>(
      `${this.config.rootUrl}/api/workflow/work-items/${workItemId}/more-info`,
    );
  }

  taskTypeMoreInfoForWorkItem(workItemId: string) {
    return this.http.get<import('./more-info/more-info.models').TaskTypeMoreInfo>(
      `${this.config.rootUrl}/api/workflow/work-items/${workItemId}/task-type-more-info`,
    );
  }

  taskTypeMoreInfo(instanceId: string, executionId: string) {
    return this.http.get<import('./more-info/more-info.models').TaskTypeMoreInfo>(
      `${this.config.rootUrl}/api/workflow/instances/${instanceId}/task-types/${executionId}/more-info`,
    );
  }

  getGroupWorkItems(groupId: string): Observable<WorkItemDto[]> {
    return apiWorkflowWorkItemsGroupGroupIdGet(this.http, this.config.rootUrl, { groupId }).pipe(
      map((r) => r.body as WorkItemDto[]),
    );
  }

  claim(workItemId: string): Observable<WorkflowWorkItemView> {
    return apiWorkflowWorkItemsWorkItemIdClaimPost(this.http, this.config.rootUrl, {
      workItemId,
    }).pipe(map((r) => r.body as WorkflowWorkItemView));
  }

  complete(workItemId: string, req: CompleteWorkItemPayload): Observable<WorkflowWorkItemView> {
    return this.http.post<WorkflowWorkItemView>(
      `${this.config.rootUrl}/api/workflow/work-items/${workItemId}/complete`,
      req,
    );
  }

  release(workItemId: string): Observable<void> {
    return apiWorkflowWorkItemsWorkItemIdReleasePost(this.http, this.config.rootUrl, {
      workItemId,
    }).pipe(map(() => undefined));
  }

  reassign(workItemId: string, newAssignmentGroupId: string): Observable<WorkflowWorkItemView> {
    return this.http.post<WorkflowWorkItemView>(
      `${this.config.rootUrl}/api/workflow/work-items/${workItemId}/reassign`,
      { newAssignmentGroupId },
    );
  }
}
