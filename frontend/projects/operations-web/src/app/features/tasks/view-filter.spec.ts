import type { FieldActivityViewFilter, TaskViewFilter } from '@ops/core/api/operations.models';
import { instanceParams, taskParams } from '@ops/core/api/operations-api.service';
import {
  compactFilter,
  resolveRange,
  sameFilter,
  storedFilter,
  toInstanceFilter,
  toTaskFilter,
} from './view-filter';

// Thursday 2026-12-03, mid-afternoon local time.
const today = new Date(2026, 11, 3, 15, 30);

describe('date presets', () => {
  it('turns each preset into inclusive local days', () => {
    expect(resolveRange({ preset: 'today' }, today)).toEqual({
      from: '2026-12-03',
      to: '2026-12-03',
    });
    expect(resolveRange({ preset: 'yesterday' }, today)).toEqual({
      from: '2026-12-02',
      to: '2026-12-02',
    });
    expect(resolveRange({ preset: 'last7' }, today)).toEqual({
      from: '2026-11-27',
      to: '2026-12-03',
    });
    expect(resolveRange({ preset: 'last30' }, today)).toEqual({
      from: '2026-11-04',
      to: '2026-12-03',
    });
    expect(resolveRange({ preset: 'thisMonth' }, today)).toEqual({
      from: '2026-12-01',
      to: '2026-12-31',
    });
    expect(resolveRange({ preset: 'next7' }, today)).toEqual({
      from: '2026-12-03',
      to: '2026-12-09',
    });
    expect(resolveRange({ preset: 'overdue' }, today)).toEqual({ from: null, to: '2026-12-02' });
  });

  it('crosses month and year ends, and keeps only well-formed custom days', () => {
    expect(resolveRange({ preset: 'yesterday' }, new Date(2027, 0, 1))).toEqual({
      from: '2026-12-31',
      to: '2026-12-31',
    });
    expect(resolveRange({ preset: 'thisMonth' }, new Date(2028, 1, 10))).toEqual({
      from: '2028-02-01',
      to: '2028-02-29',
    });
    expect(resolveRange({ preset: 'custom', from: '2026-11-01', to: 'not-a-day' }, today)).toEqual({
      from: '2026-11-01',
      to: null,
    });
    expect(resolveRange(null, today)).toEqual({ from: null, to: null });
  });
});

describe('grid filters as tabs keep them', () => {
  it('sends a field-activities tab as the query, with its range resolved', () => {
    const view: FieldActivityViewFilter = {
      status: 'active',
      activityTypeCode: 'LEAK',
      businessStatusCode: 'IN_PROGRESS',
      workflowId: 'w1',
      started: { preset: 'last7' },
    };
    const filter = toInstanceFilter(view, today);
    expect(filter.startedFrom).toBe('2026-11-27');
    expect(filter.startedTo).toBe('2026-12-03');
    expect(instanceParams(filter).get('businessStatusCode')).toBe('IN_PROGRESS');
    expect(instanceParams(filter).keys().sort()).toEqual([
      'activityTypeCode',
      'businessStatusCode',
      'startedFrom',
      'startedTo',
      'status',
      'workflowId',
    ]);
  });

  it('sends a tasks tab with its due range resolved', () => {
    const view: TaskViewFilter = {
      status: 'open',
      due: { preset: 'overdue' },
      mine: true,
      businessStatusCode: 'READY',
    };
    const filter = toTaskFilter(view, today);
    expect(filter).toEqual(
      expect.objectContaining({ status: 'open', mine: true, dueFrom: null, dueTo: '2026-12-02' }),
    );
    expect(taskParams(filter).get('businessStatusCode')).toBe('READY');
  });

  it('stores only what narrows the grid, so equal selections compare equal', () => {
    const shown: FieldActivityViewFilter = {
      status: 'active',
      search: '  ',
      mine: false,
      priority: null,
      clusterCode: 'CC',
      started: { preset: 'custom', from: null, to: null },
    };
    expect(compactFilter(shown)).toEqual({
      clusterCode: 'CC',
      status: 'active',
    } as FieldActivityViewFilter);
    expect(sameFilter(shown, { clusterCode: 'CC', status: 'active' })).toBe(true);
    expect(sameFilter(shown, { status: 'active' })).toBe(false);
    expect(
      sameFilter(
        { status: 'all', started: { preset: 'last7' } },
        { status: 'all', started: { preset: 'last30' } },
      ),
    ).toBe(false);
  });

  it('leaves the status filter out of a saved tab, which the server does not keep', () => {
    const current: FieldActivityViewFilter = {
      status: 'active',
      priority: 'URGENT',
      businessStatusCode: 'IN_PROGRESS',
    };
    expect(storedFilter(current)).toEqual({
      priority: 'URGENT',
      status: 'active',
    } as FieldActivityViewFilter);
    expect(sameFilter(current, { status: 'active', priority: 'URGENT' })).toBe(true);
  });
});
