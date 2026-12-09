import { normalizeFieldKey } from '@nwfm/shared/components/dynamic-form/locked-values';
import type { StepMappingSnapshot } from '@ops/core/api/operations.models';

/*
 * What a step's mapping snapshot means for the form being shown, ported from the management app's
 * `workflow-step-mapping.ts` (whose module also holds session-draft memory this app does not use).
 * Keep the two in step: the server compares ReadOnly values exactly.
 *
 * - `none`: the step maps nothing into its form.
 * - `waiting`: the mapping has not completed yet; the form must not be submitted.
 * - `ready`: ReadOnly values are locked and Prefill values seed the form once.
 * - `invalid`: the snapshot does not match this form; apply nothing and refuse to submit.
 */
export type StepMappingState = 'none' | 'waiting' | 'ready' | 'invalid';

export interface ResolvedStepMapping {
  state: StepMappingState;
  /** `fieldKey` → exact typed JSON the server compares. */
  locked: Record<string, unknown>;
  /** Editable initial values. */
  prefill: Record<string, unknown>;
  problems: string[];
}

export interface StepMappingFormPins {
  formId: string;
  versionNo: number;
  visitId?: string | null;
  stepId?: string | null;
}

const same = (a: string | null | undefined, b: string | null | undefined) =>
  (a ?? '').toLowerCase() === (b ?? '').toLowerCase();

export function resolveStepMapping(
  form: StepMappingFormPins,
  snapshot: StepMappingSnapshot | null | undefined,
): ResolvedStepMapping {
  const empty = (state: StepMappingState, problems: string[] = []): ResolvedStepMapping => ({
    state,
    locked: {},
    prefill: {},
    problems,
  });
  if (!snapshot) return empty('none');
  if (snapshot.status !== 'Completed') return empty('waiting');
  const problems: string[] = [];
  if (form.visitId && !same(form.visitId, snapshot.visitId))
    problems.push('The mapped values belong to a different visit of this step.');
  const locked: Record<string, unknown> = {};
  const prefill: Record<string, unknown> = {};
  const seen = new Set<string>();
  for (const value of snapshot.values ?? []) {
    if (!same(value.formId, form.formId) || value.formVersion !== form.versionNo)
      problems.push(`"${value.fieldKey}" is mapped to a different form or form version.`);
    else if (form.stepId && value.formStepId !== form.stepId)
      problems.push(`"${value.fieldKey}" is mapped to a different step form.`);
    const normalized = normalizeFieldKey(value.fieldKey);
    if (!normalized || seen.has(normalized))
      problems.push(`"${value.fieldKey}" is mapped more than once.`);
    seen.add(normalized);
    if (value.mode === 'ReadOnly') locked[value.fieldKey] = value.value;
    else if (value.mode === 'Prefill') prefill[value.fieldKey] = value.value;
    else problems.push(`"${value.fieldKey}" has an unknown mapping mode.`);
  }
  if (problems.length) return empty('invalid', problems);
  return { state: 'ready', locked, prefill, problems };
}

/** Applies Prefill values to the answers; a key already answered is never replaced, and `null` counts. */
export function withPrefill(
  answers: Record<string, unknown>,
  prefill: Record<string, unknown>,
): Record<string, unknown> {
  const next = { ...answers };
  const existing = new Set(Object.keys(answers).map(normalizeFieldKey));
  for (const [key, value] of Object.entries(prefill))
    if (!existing.has(normalizeFieldKey(key))) next[key] = value;
  return next;
}
