import type { WorkspaceExecution, WorkspaceHistory } from '@ops/core/api/operations.models';
import { timelineEntries } from './task-display';

const ROOT = 'root';
const CHILD = 'child';
const OPERATOR = 'u1';

let seq = 0;
function evt(
  type: string,
  at: string,
  nodeKey: string | null,
  options: { instanceId?: string; actor?: boolean; payload?: object } = {},
): WorkspaceHistory {
  return {
    id: `e${++seq}`,
    instanceId: options.instanceId ?? ROOT,
    type,
    nodeKey,
    actorId: options.actor ? OPERATOR : null,
    actorName: options.actor ? 'Operations operator' : null,
    occurredAt: `2026-11-24T${at}Z`,
    payloadJson: options.payload ? JSON.stringify(options.payload) : null,
  };
}

function execution(id: string, name: string, steps: [string, string][]): WorkspaceExecution {
  return {
    id,
    parentInstanceId: id === ROOT ? null : ROOT,
    parentActivityInstanceId: null,
    name,
    status: 'Running',
    activities: steps.map(([nodeKey, stepName]) => ({ nodeKey, name: stepName })),
  } as unknown as WorkspaceExecution;
}

const EXECUTIONS = [
  execution(ROOT, 'Leak Repair Request', [['inspection', '1 Leak Inspection']]),
  execution(CHILD, 'Leak Inspection', [
    ['register', '1.1 Register the complaint'],
    ['inspect', '1.2 Inspect the site'],
  ]),
];

/** Shaped like the timeline the user reported: a request whose first step runs a sub-workflow. */
function reportedHistory(): WorkspaceHistory[] {
  return [
    evt('InstanceStarted', '03:09:00', 'start', { actor: true }),
    evt('ActivityStarted', '03:09:00', 'inspection'),
    evt('InstanceStarted', '03:09:01', 'start', { instanceId: CHILD, actor: true }),
    evt('ActivityStarted', '03:09:01', 'register', { instanceId: CHILD }),
    evt('CandidateAssigned', '03:09:01', 'register', { instanceId: CHILD }),
    evt('WorkItemClaimed', '03:14:00', null, { instanceId: CHILD, actor: true }),
    evt('FormSubmitted', '03:14:10', 'register', {
      instanceId: CHILD,
      actor: true,
      payload: { comment: 'first' },
    }),
    evt('WorkItemCompleted', '03:14:10', 'register', {
      instanceId: CHILD,
      actor: true,
      payload: { outcome: 'APPROVE', comment: 'first' },
    }),
    evt('ActivityCompleted', '03:14:11', 'register', { instanceId: CHILD }),
    evt('ActivityStarted', '03:14:11', 'inspect', { instanceId: CHILD }),
    evt('CandidateAssigned', '03:14:11', 'inspect', { instanceId: CHILD }),
    evt('InstanceCompleted', '03:18:00', 'end', { instanceId: CHILD }),
  ];
}

describe('timelineEntries', () => {
  it('shows one start, one offer and one completion per step in the key view', () => {
    const entries = timelineEntries(reportedHistory(), ROOT, EXECUTIONS, 'en', false);
    const lines = entries.map((e) => `${e.label}|${e.badge ?? ''}`).reverse();
    expect(lines).toEqual([
      'Instance started|',
      'Step started|1 Leak Inspection',
      'Task offered|1.1 Register the complaint',
      'Task taken|1.1 Register the complaint',
      'Task completed|1.1 Register the complaint',
      'Task offered|1.2 Inspect the site',
      'Sub-workflow completed|Leak Inspection',
    ]);
  });

  it('keeps the outcome and comment on the completion', () => {
    const entries = timelineEntries(reportedHistory(), ROOT, EXECUTIONS, 'en', false);
    expect(entries.find((e) => e.event.type === 'WorkItemCompleted')?.detail).toBe(
      'APPROVE — first',
    );
  });

  it('keeps a form submitted on an intermediate form step', () => {
    const history = [
      evt('FormSubmitted', '04:00:00', 'register', { instanceId: CHILD, actor: true }),
      evt('FormSubmitted', '04:05:00', 'register', { instanceId: CHILD, actor: true }),
      evt('WorkItemCompleted', '04:05:00', 'register', { instanceId: CHILD, actor: true }),
    ];
    const types = timelineEntries(history, ROOT, EXECUTIONS, 'en', false).map((e) => e.event.type);
    expect(types).toEqual(['WorkItemCompleted', 'FormSubmitted']);
  });

  it('shows every event with system events on, still labelling the sub-workflow', () => {
    const history = reportedHistory();
    const entries = timelineEntries(history, ROOT, EXECUTIONS, 'ar', true);
    expect(entries.length).toBe(history.length);
    const childStart = entries.find(
      (e) => e.event.type === 'InstanceStarted' && e.event.instanceId === CHILD,
    );
    expect(childStart?.label).toBe('بدأ المسار الفرعي');
    expect(childStart?.badge).toBe('Leak Inspection');
    const rootStart = entries.find(
      (e) => e.event.type === 'InstanceStarted' && e.event.instanceId === ROOT,
    );
    expect(rootStart?.badge).toBeNull();
  });

  it('colours events by what happened', () => {
    const entries = timelineEntries(reportedHistory(), ROOT, EXECUTIONS, 'en', false);
    expect(entries.find((e) => e.event.type === 'WorkItemCompleted')?.tone).toBe('green');
    expect(entries.find((e) => e.event.type === 'WorkItemClaimed')?.tone).toBe('amber');
  });
});
