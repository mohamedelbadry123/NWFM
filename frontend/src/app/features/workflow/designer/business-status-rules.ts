export interface TransitionStatusEffect {
  activityStatusCode?: string;
  taskTypeStatusCode?: string;
}
export interface BranchStatusOutcome {
  outcome?: string;
  activityStatusCode?: string;
}
export interface JoinStatusDecision {
  outcomes: BranchStatusOutcome[];
  otherwise: 'Keep' | 'Set';
  activityStatusCode?: string;
}
export interface BusinessStatusRules {
  schemaVersion: 1;
  transitions?: Record<string, TransitionStatusEffect>;
  joins?: Record<string, JoinStatusDecision>;
}
export function updateStatusRule<K extends 'transitions' | 'joins'>(
  current: BusinessStatusRules | undefined,
  group: K,
  key: string,
  value: NonNullable<BusinessStatusRules[K]>[string] | undefined,
): BusinessStatusRules | undefined {
  const entries: Record<string, TransitionStatusEffect | JoinStatusDecision> = value
    ? { ...current?.[group], [key]: value }
    : { ...current?.[group] };
  if (!value) delete entries[key];
  const rules: BusinessStatusRules = { schemaVersion: 1, ...current, [group]: entries };
  if (!Object.keys(entries).length) delete rules[group];
  return rules.transitions || rules.joins ? rules : undefined;
}
