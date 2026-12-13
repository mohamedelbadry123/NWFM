import { seedTestStatuses } from '@ops/core/api/status-catalog.testing';
import type {
  BusinessStatus,
  MoreInfoField,
  WorkspaceActivity,
  WorkspaceExecution,
  WorkspaceHistory,
} from '@ops/core/api/operations.models';
import {
  businessStatusName,
  businessStatusesByCode,
  statusChangeDetail,
  statusEventLabel,
  timelineEntries,
} from './task-display';
import { HttpErrorResponse } from '@angular/common/http';
import {
  hasTaskTypeMoreInfo,
  moreInfoLoadFailure,
  moreInfoText,
  orderedMoreInfoFields,
  taskTypeStateView,
  taskTypeVisits,
} from './task-types';

const OPEN: BusinessStatus = { code: 'OPEN', nameEn: 'Open', nameAr: 'مفتوح' };
const SURVEY: BusinessStatus = { code: 'SURVEY', nameEn: 'Under survey', nameAr: 'قيد المسح' };

function activity(overrides: Partial<WorkspaceActivity>): WorkspaceActivity {
  return {
    id: 'a',
    nodeKey: 'node',
    name: 'Activity',
    type: 'UserTask',
    status: 'Completed',
    phase: null,
    startedAt: '2026-12-01T08:00:00Z',
    completedAt: null,
    dueAt: null,
    departmentCode: null,
    fieldActivityCode: null,
    tasks: [],
    assignedTo: null,
    ...overrides,
  };
}

function execution(
  id: string,
  activities: WorkspaceActivity[],
  status?: BusinessStatus,
): WorkspaceExecution {
  return {
    id,
    parentInstanceId: null,
    parentActivityInstanceId: null,
    name: id,
    status: 'Running',
    activities,
    businessStatus: status ?? null,
  };
}

function field(overrides: Partial<MoreInfoField>): MoreInfoField {
  return {
    id: 'f',
    labelEn: 'Field',
    labelAr: 'حقل',
    state: 'Available',
    value: 'x',
    ...overrides,
  };
}

describe('taskTypeVisits', () => {
  it('lists only main activities, current first, then finished, then not started', () => {
    const root = execution('root', [
      activity({ id: 'done', type: 'MainActivity', status: 'Completed' }),
      activity({ id: 'step', type: 'UserTask', status: 'Active' }),
      activity({ id: 'later', type: 'MainActivity', status: 'Pending' }),
      activity({ id: 'now', type: 'MainActivity', status: 'Active', isCurrentTaskType: true }),
    ]);
    const visits = taskTypeVisits([{ execution: root, depth: 0 }]);
    expect(visits.map((v) => v.activity.id)).toEqual(['now', 'done', 'later']);
  });
});

describe('business statuses', () => {
  it('names a status in the reader language, falling back to the other name and the code', () => {
    expect(businessStatusName(OPEN, 'ar')).toBe('مفتوح');
    expect(businessStatusName({ code: 'X', nameEn: 'Only English', nameAr: '' }, 'ar')).toBe(
      'Only English',
    );
    expect(businessStatusName({ code: 'X', nameEn: '', nameAr: '' }, 'en')).toBe('X');
    expect(businessStatusName(null, 'en')).toBeNull();
  });

  it('collects every status the tree mentions by code', () => {
    const tree = [
      execution(
        'root',
        [
          activity({
            type: 'MainActivity',
            businessStatus: SURVEY,
            currentSteps: [
              {
                instanceId: 'c',
                stepExecutionId: 's',
                nodeKey: 'n',
                name: 'Step',
                status: 'Active',
                businessStatus: { code: 'STEP', nameEn: 'Step status', nameAr: 'حالة' },
                workItemIds: [],
              },
            ],
          }),
        ],
        OPEN,
      ),
    ];
    expect([...businessStatusesByCode(tree).keys()]).toEqual(['OPEN', 'SURVEY', 'STEP']);
  });

  it('describes a status change with names it knows and codes it does not', () => {
    const known = new Map([[OPEN.code, OPEN]]);
    const payload = JSON.stringify({ level: 'Activity', previous: 'OPEN', current: 'CLOSED' });
    expect(statusChangeDetail(payload, known, 'en')).toBe('Open → CLOSED');
    expect(statusChangeDetail(JSON.stringify({ current: 'OPEN' }), known, 'en')).toBe(
      'Not set → Open',
    );
    expect(statusChangeDetail(JSON.stringify({ comment: 'hi' }), known, 'en')).toBeNull();
    expect(statusChangeDetail('not json', known, 'en')).toBeNull();
  });

  it('labels a status change by the level it moved', () => {
    const at = (level: string) => JSON.stringify({ level });
    expect(statusEventLabel('BusinessStatusChanged', at('TaskType'), 'en')).toBe(
      'Task type status changed',
    );
    expect(statusEventLabel('BusinessStatusChanged', at('Step'), 'en')).toBe('Step status changed');
    expect(statusEventLabel('JoinStatusResolved', at('Activity'), 'en')).toBe(
      'Activity status changed',
    );
    expect(statusEventLabel('BranchStatusProposed', at('Activity'), 'en')).toBe(
      'Branch status proposed',
    );
  });

  it('shows status changes in the key timeline and hides branch proposals', () => {
    const root = execution('root', [activity({ nodeKey: 'survey', name: 'Survey' })], OPEN);
    const event = (id: string, type: string, payload: object): WorkspaceHistory => ({
      id,
      instanceId: 'root',
      type,
      nodeKey: 'survey',
      actorId: null,
      actorName: null,
      occurredAt: '2026-12-01T08:00:00Z',
      payloadJson: JSON.stringify(payload),
    });
    const entries = timelineEntries(
      [
        event('1', 'BusinessStatusChanged', { level: 'Activity', previous: null, current: 'OPEN' }),
        event('2', 'BranchStatusProposed', { level: 'Activity', current: 'OPEN' }),
      ],
      'root',
      [root],
      'en',
      false,
    );
    expect(entries.map((e) => [e.label, e.badge, e.detail])).toEqual([
      ['Activity status changed', 'Survey', 'Not set → Open'],
    ]);
  });
});

describe('More Info', () => {
  it('says why a value is not shown before showing any value', () => {
    expect(moreInfoText(field({ state: 'Restricted', value: 'secret' }), 'en')).toBe('Restricted');
    expect(moreInfoText(field({ state: 'Missing', value: null }), 'en')).toBe(
      'Waiting for source data',
    );
    expect(moreInfoText(field({ value: null }), 'en')).toBe('No value');
    expect(moreInfoText(field({ value: true }), 'ar')).toBe('نعم');
    expect(moreInfoText(field({ value: 42 }), 'en')).toBe('42');
  });

  it('orders placed fields by row then column, and keeps unplaced fields as sent', () => {
    const placed = [
      field({ id: 'b', placement: { row: 2, column: 1, span: 6 } }),
      field({ id: 'a2', placement: { row: 1, column: 4, span: 3 } }),
      field({ id: 'a1', placement: { row: 1, column: 1, span: 3 } }),
    ];
    expect(orderedMoreInfoFields(placed).map((f) => f.id)).toEqual(['a1', 'a2', 'b']);
    const loose = [
      field({ id: 'z' }),
      field({ id: 'y', placement: { row: 1, column: 1, span: 1 } }),
    ];
    expect(orderedMoreInfoFields(loose).map((f) => f.id)).toEqual(['z', 'y']);
  });
});

describe('task More Info', () => {
  it('offers More Info only for steps inside a Task Type sub-workflow', () => {
    expect(hasTaskTypeMoreInfo({ instanceId: 'child', rootInstanceId: 'root' })).toBe(true);
    expect(hasTaskTypeMoreInfo({ instanceId: 'root', rootInstanceId: 'root' })).toBe(false);
  });

  it('reads a refused or unknown task as unavailable, and anything else as a retryable error', () => {
    expect(moreInfoLoadFailure(new HttpErrorResponse({ status: 404 }))).toBe('hidden');
    expect(moreInfoLoadFailure(new HttpErrorResponse({ status: 403 }))).toBe('hidden');
    expect(moreInfoLoadFailure(new HttpErrorResponse({ status: 500 }))).toBe('error');
    expect(moreInfoLoadFailure(new HttpErrorResponse({ status: 0 }))).toBe('error');
    expect(moreInfoLoadFailure(new Error('boom'))).toBe('error');
  });

  it('labels each Task Type state the response reports, in the reader language', () => {
    expect(taskTypeStateView('Active', 'en')).toEqual({ label: 'Current', severity: 'info' });
    expect(taskTypeStateView('Historical', 'en').label).toBe('Finished');
    expect(taskTypeStateView('Unconfigured', 'en')).toEqual({
      label: 'Not configured',
      severity: 'warn',
    });
    expect(taskTypeStateView('Unavailable', 'ar').label).toBe('غير متوفر');
  });
});

// The app reads the status catalog from the API; specs seed the same entries.
beforeEach(() => seedTestStatuses());
