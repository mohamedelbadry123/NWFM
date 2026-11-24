import { instanceParams } from '@ops/core/api/operations-api.service';
import type {
  OperationsWorkflow,
  StepMappingSnapshot,
  TaskOutcome,
} from '@ops/core/api/operations.models';
import { workItemOfContext } from '@ops/core/interceptors/shared-api.interceptor';
import { draftFields, draftProblems, emptyDraft } from './instance-fields.component';
import { withinStartLocations } from './start-instance-dialog.component';
import { resolveStepMapping, withPrefill } from './step-mapping';
import { answerText, schemaFields, submitOutcome } from './task-display';
import { dayParam, narrowestCode } from './tasks-page.component';

function outcome(key: string, overrides: Partial<TaskOutcome> = {}): TaskOutcome {
  return {
    outcomeKey: key,
    name: key,
    nameAr: null,
    description: null,
    sortOrder: 0,
    requiresComment: false,
    isDefault: false,
    isActive: true,
    ...overrides,
  };
}

describe('step form submit', () => {
  it('sends the default outcome, else the first that is not a rejection', () => {
    expect(
      submitOutcome([
        outcome('REJECT', { sortOrder: 0 }),
        outcome('APPROVE', { sortOrder: 1, isDefault: true }),
      ])?.outcomeKey,
    ).toBe('APPROVE');
    expect(
      submitOutcome([outcome('REJECT', { sortOrder: 0 }), outcome('DONE', { sortOrder: 1 })])
        ?.outcomeKey,
    ).toBe('DONE');
    expect(submitOutcome([outcome('APPROVE', { isActive: false, isDefault: true })])).toBeNull();
    expect(submitOutcome(null)).toBeNull();
  });
});

describe('step mapping', () => {
  const form = { formId: 'F1', versionNo: 2, visitId: 'V1', stepId: 'S1' };
  const snapshot = (overrides: Partial<StepMappingSnapshot> = {}): StepMappingSnapshot => ({
    invocationId: 'I1',
    visitId: 'V1',
    status: 'Completed',
    values: [
      {
        formStepId: 'S1',
        formId: 'F1',
        formVersion: 2,
        fieldKey: 'meter',
        mode: 'ReadOnly',
        value: 42,
      },
      {
        formStepId: 'S1',
        formId: 'F1',
        formVersion: 2,
        fieldKey: 'notes',
        mode: 'Prefill',
        value: null,
      },
    ],
    ...overrides,
  });

  it('locks ReadOnly values and seeds Prefill ones, keeping what was already answered', () => {
    const resolved = resolveStepMapping(form, snapshot());
    expect(resolved.state).toBe('ready');
    expect(resolved.locked).toEqual({ meter: 42 });
    expect(withPrefill({}, resolved.prefill)).toEqual({ notes: null });
    expect(withPrefill({ notes: 'typed' }, resolved.prefill)).toEqual({ notes: 'typed' });
  });

  it('waits for a running mapping and refuses one made for another form or visit', () => {
    expect(resolveStepMapping(form, snapshot({ status: 'Preparing' })).state).toBe('waiting');
    expect(resolveStepMapping(form, snapshot({ visitId: 'OTHER' })).state).toBe('invalid');
    expect(resolveStepMapping({ ...form, versionNo: 3 }, snapshot()).state).toBe('invalid');
    expect(resolveStepMapping(form, null).state).toBe('none');
  });
});

describe('earlier answers', () => {
  it('reads labels in form order through sections', () => {
    const schema = JSON.stringify({
      elements: [
        { type: 'text', data_name: 'a', label_en: 'A', label_ar: 'أ' },
        { type: 'section', elements: [{ type: 'yes_no', data_name: 'b', label_en: 'B' }] },
      ],
    });
    expect(schemaFields(schema).map((f) => [f.key, f.labelEn, f.labelAr])).toEqual([
      ['a', 'A', 'أ'],
      ['b', 'B', 'B'],
    ]);
    expect(schemaFields('not json')).toEqual([]);
  });

  it('shows answers as one line: yes/no, files, map points', () => {
    expect(answerText(false, 'en')).toBe('No');
    expect(answerText('yes', 'ar')).toBe('نعم');
    expect(answerText([{ fileId: 'x' }, { fileId: 'y' }], 'en')).toBe('2 file(s)');
    expect(answerText({ lat: 24.1, lng: 46.2, address: 'Al Malaz' }, 'en')).toBe('Al Malaz');
    expect(answerText(null, 'en')).toBe('—');
  });
});

describe('grid filters', () => {
  it('sends only the filters in force', () => {
    const params = instanceParams({
      status: 'active',
      search: '  ',
      priority: 'HIGH',
      cbuCode: 'R1',
      startedFrom: '2026-11-01',
      mine: false,
    });
    expect(params.keys().sort()).toEqual(['cbuCode', 'priority', 'startedFrom', 'status']);
    expect(params.get('priority')).toBe('HIGH');
  });

  it('turns a picked date into the local day and badges the narrowest org level', () => {
    expect(dayParam(new Date(2026, 0, 5, 23, 30))).toBe('2026-01-05');
    expect(dayParam(null)).toBeNull();
    expect(
      narrowestCode({
        clusterCode: 'CC',
        cbuCode: 'R1',
        branchCode: null,
        operationAreaCode: null,
      }),
    ).toBe('R1');
    expect(
      narrowestCode({
        clusterCode: null,
        cbuCode: null,
        branchCode: null,
        operationAreaCode: null,
      }),
    ).toBeNull();
  });
});

describe('work item files', () => {
  it('reads the work item from a form context', () => {
    expect(workItemOfContext('w1:v1')).toBe('w1');
    expect(workItemOfContext('w1')).toBe('w1');
    expect(workItemOfContext(null)).toBeNull();
  });
});

describe('starting a request', () => {
  const workflow = {
    startLocations: [
      {
        level: 'Cbu',
        code: 'R1',
        nameEn: 'R1',
        nameAr: null,
        location: { clusterCode: 'CC', cbuCode: 'R1', branchCode: null, operationAreaCode: null },
      },
    ],
  } as unknown as OperationsWorkflow;

  it('accepts a location inside a start place and refuses one outside', () => {
    expect(
      withinStartLocations(
        { clusterCode: 'CC', cbuCode: 'R1', branchCode: 'B7', operationAreaCode: null },
        workflow,
      ),
    ).toBe(true);
    expect(
      withinStartLocations(
        { clusterCode: 'CC', cbuCode: 'R2', branchCode: null, operationAreaCode: null },
        workflow,
      ),
    ).toBe(false);
  });

  it('needs a cluster, a CBU and a map point, and sends the point as numbers', () => {
    const draft = emptyDraft();
    expect(draftProblems(draft, 'en')).toHaveLength(2);
    draft.location = {
      clusterCode: 'CC',
      cbuCode: 'R1',
      branchCode: null,
      operationAreaCode: null,
    };
    draft.point = { lat: 24.66, lng: 46.73, address: 'Al Malaz' };
    expect(draftProblems(draft, 'en')).toEqual([]);
    expect(draftFields(draft)).toMatchObject({
      latitude: 24.66,
      longitude: 46.73,
      address: 'Al Malaz',
      priority: 'NORMAL',
    });
  });
});
