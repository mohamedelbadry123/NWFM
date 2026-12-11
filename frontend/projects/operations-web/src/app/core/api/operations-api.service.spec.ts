import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OperationsApiService } from './operations-api.service';

describe('OperationsApiService activity reads', () => {
  let api: OperationsApiService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    api = TestBed.inject(OperationsApiService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('reads a field activity from the workflow API’s two GET endpoints, same origin', () => {
    api.activityOverview('root-1').subscribe();
    api.currentTaskType('root-1').subscribe();

    expect(http.expectOne('/api/workflow/activities/root-1').request.method).toBe('GET');
    expect(http.expectOne('/api/workflow/activities/root-1/current-task-type').request.method).toBe(
      'GET',
    );
  });

  it('no longer offers the retired detail, graph, audience or per-visit More Info calls', () => {
    for (const retired of ['instance', 'graph', 'assignees', 'taskTypeMoreInfo'])
      expect(retired in api).toBe(false);
    // The grid popups keep their More Info reads.
    api.instanceMoreInfo('root-1').subscribe();
    api.taskMoreInfo('task-1').subscribe();
    http.expectOne('/api/operations/instances/root-1/more-info');
    http.expectOne('/api/operations/tasks/task-1/more-info');
  });

  it('reads a grid row’s form by its work item, outside the activity reads', () => {
    api.taskForm('task-7').subscribe();

    expect(http.expectOne('/api/operations/tasks/task-7/form').request.method).toBe('GET');
  });
});
