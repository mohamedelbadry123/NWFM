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

  it('reads a field activity and a selected Task Type visit from the two workflow GETs, same origin', () => {
    api.activityDetails('root-1').subscribe();
    api.taskTypeView('root-1', { visitId: 'exec-2' }).subscribe();
    api.taskTypeView('root-1', { workItemId: 'task-9' }).subscribe();

    expect(http.expectOne('/api/workflow/activities/root-1').request.method).toBe('GET');
    const byVisit = http.expectOne(
      (r) =>
        r.url === '/api/workflow/activities/root-1/current-task-type' && r.params.has('visitId'),
    ).request;
    expect([
      byVisit.method,
      byVisit.params.get('visitId'),
      byVisit.params.has('workItemId'),
    ]).toEqual(['GET', 'exec-2', false]);
    const byTask = http.expectOne(
      (r) =>
        r.url === '/api/workflow/activities/root-1/current-task-type' && r.params.has('workItemId'),
    ).request;
    expect([byTask.method, byTask.params.get('workItemId'), byTask.params.has('visitId')]).toEqual([
      'GET',
      'task-9',
      false,
    ]);
  });

  it('no longer offers the retired detail, graph, audience or per-visit More Info calls', () => {
    for (const retired of [
      'instance',
      'graph',
      'assignees',
      'taskTypeMoreInfo',
      'activityOverview',
      'currentTaskType',
      'taskTypeVisit',
      'workItemTaskTypeVisit',
    ])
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
