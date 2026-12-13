import { seedTestStatuses } from '@ops/core/api/status-catalog.testing';
import type {
  OperationsCurrentStep,
  OperationsInstanceRow,
  WorkspaceExecution,
} from '@ops/core/api/operations.models';
import {
  assignmentState,
  currentStepName,
  historyDetail,
  historyLabel,
  isKeyHistoryEvent,
  locationText,
  needsMe,
  orderedExecutions,
  statusSeverity,
  statusView,
  stepHolder,
  distinctStatusName,
} from './task-display';

function step(overrides: Partial<OperationsCurrentStep> = {}): OperationsCurrentStep {
  return {
    workItemId: 'w1',
    instanceId: 'i1',
    stepName: 'Review',
    phase: null,
    status: 'Pending',
    assignedTo: 'Reviewers',
    claimedByUserId: null,
    claimedByName: null,
    dueAt: null,
    overdue: false,
    claimedByMe: false,
    eligible: false,
    ...overrides,
  };
}

function row(steps: OperationsCurrentStep[], activeSteps: string[] = []): OperationsInstanceRow {
  return {
    id: 'i1',
    definitionId: 'd1',
    workflowName: 'Main',
    status: 'Running',
    reference: null,
    startedAt: '2026-01-01T00:00:00Z',
    completedAt: null,
    startedByUserId: null,
    startedByName: null,
    location: { clusterCode: 'CC', cbuCode: 'R1', branchCode: null, operationAreaCode: null },
    activeSteps,
    currentSteps: steps,
    priority: 'NORMAL',
    departmentCode: null,
    dueAt: null,
    activityTypeCode: null,
  };
}

function run(id: string, parent: string | null): WorkspaceExecution {
  return {
    id,
    parentInstanceId: parent,
    parentActivityInstanceId: null,
    name: id,
    status: 'Running',
    activities: [],
  };
}

describe('task display', () => {
  it('names known statuses in both languages and passes unknown ones through', () => {
    expect(statusView('Running', 'en')).toEqual({ label: 'In progress', tone: 'blue' });
    expect(statusView('Running', 'ar').label).toBe('قيد التنفيذ');
    expect(statusView('Mystery', 'en')).toEqual({ label: 'Mystery', tone: 'slate' });
  });

  it('reads a step as unassigned, assigned to a person, or held by a field team', () => {
    expect(assignmentState(step(), 'en')).toEqual({
      kind: 'unassigned',
      label: 'Unassigned',
      severity: 'secondary',
      name: '',
    });
    expect(assignmentState(step({ assignedTeamName: 'Crew R1' }), 'en')).toEqual({
      kind: 'team',
      label: 'FT assigned',
      severity: 'success',
      name: 'Crew R1',
    });
    const taken = assignmentState(
      step({ claimedByName: 'Sara', assignedTeamName: 'Crew R1' }),
      'en',
    );
    expect(taken.kind).toBe('assigned');
    expect(taken.severity).toBe('info');
    expect(taken.name).toBe('Sara');
    expect(assignmentState(step({ claimedByName: 'Sara', claimedByMe: true }), 'ar').name).toBe(
      'أنت',
    );
  });

  it('sorts by the holder name and never by the group a step is offered to', () => {
    expect(stepHolder(step(), 'en')).toBe('');
    expect(stepHolder(step({ claimedByName: 'Sara' }), 'en')).toBe('Sara');
    expect(stepHolder(step({ assignedTeamName: 'Crew R1' }), 'en')).toBe('Crew R1');
  });

  it('flags rows with work the operator may take or already holds', () => {
    expect(needsMe(row([step()]))).toBe(false);
    expect(needsMe(row([step({ eligible: true })]))).toBe(true);
    expect(needsMe(row([step({ eligible: true, status: 'Claimed' })]))).toBe(false);
    expect(needsMe(row([step({ status: 'Claimed', claimedByMe: true })]))).toBe(true);
  });

  it('reports the open task first, then the running activity', () => {
    expect(currentStepName(row([step({ stepName: 'Approve' })], ['Child work']))).toBe('Approve');
    expect(currentStepName(row([], ['Child work']))).toBe('Child work');
    expect(currentStepName(row([]))).toBeNull();
  });

  it('joins the location levels that are present', () => {
    expect(
      locationText({ clusterCode: 'CC', cbuCode: 'R1', branchCode: 'B1', operationAreaCode: null }),
    ).toBe('CC / R1 / B1');
    expect(
      locationText({ clusterCode: null, cbuCode: null, branchCode: null, operationAreaCode: null }),
    ).toBe('—');
  });

  it('orders executions depth-first under their parents', () => {
    const ordered = orderedExecutions([
      run('child-b', 'root'),
      run('grandchild', 'child-a'),
      run('root', null),
      run('child-a', 'root'),
    ]);
    expect(ordered.map((o) => `${o.execution.id}:${o.depth}`)).toEqual([
      'root:0',
      'child-b:1',
      'child-a:1',
      'grandchild:2',
    ]);
  });

  it('labels history events and reads their comment or outcome', () => {
    expect(historyLabel('WorkItemCompleted', 'en')).toBe('Task completed');
    expect(historyLabel('TransitionTaken', 'en')).toBe('Transition Taken');
    expect(isKeyHistoryEvent('CommentAdded')).toBe(true);
    expect(isKeyHistoryEvent('VariableSet')).toBe(false);
    expect(historyDetail('{"comment":"Looks fine","outcome":"APPROVE"}')).toBe(
      'APPROVE — Looks fine',
    );
    expect(historyDetail('not json')).toBeNull();
    expect(historyDetail(null)).toBeNull();
  });

  it('maps statuses to the tag severities the management app uses', () => {
    expect(statusSeverity('Completed')).toBe('success');
    expect(statusSeverity('Running')).toBe('info');
    expect(statusSeverity('Pending')).toBe('warn');
    expect(statusSeverity('Failed')).toBe('danger');
    expect(statusSeverity('SomethingNew')).toBe('secondary');
  });
});

describe('distinctStatusName', () => {
  it('hides an activity status that only repeats the engine status', () => {
    expect(distinctStatusName('In Progress', 'In progress')).toBeNull();
    expect(distinctStatusName('In_progress', 'In progress')).toBeNull();
  });

  it('keeps a status that says something else, and nothing when there is none', () => {
    expect(distinctStatusName('Waiting for parts', 'In progress')).toBe('Waiting for parts');
    expect(distinctStatusName(null, 'In progress')).toBeNull();
  });
});

// The app reads the status catalog from the API; specs seed the same entries.
beforeEach(() => seedTestStatuses());
