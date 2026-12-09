import type {
  DateRange,
  FieldActivityViewFilter,
  InstanceFilter,
  RangePreset,
  TaskFilter,
  TaskViewFilter,
} from '@ops/core/api/operations.models';

/**
 * The grids keep their filters as the caption shows them (and a saved tab stores them): date filters are moving
 * presets such as "last 7 days", worked out against today's date only when the query is sent.
 */

/** The presets each grid offers: when a request started, or when a task is due. */
export const STARTED_PRESETS: RangePreset[] = [
  'today',
  'yesterday',
  'last7',
  'last30',
  'thisMonth',
  'custom',
];
export const DUE_PRESETS: RangePreset[] = ['overdue', 'today', 'next7', 'thisMonth', 'custom'];

const PRESET_LABELS: Record<RangePreset, { en: string; ar: string }> = {
  today: { en: 'Today', ar: 'اليوم' },
  yesterday: { en: 'Yesterday', ar: 'أمس' },
  last7: { en: 'Last 7 days', ar: 'آخر 7 أيام' },
  last30: { en: 'Last 30 days', ar: 'آخر 30 يوماً' },
  thisMonth: { en: 'This month', ar: 'هذا الشهر' },
  next7: { en: 'Next 7 days', ar: 'الأيام السبعة القادمة' },
  overdue: { en: 'Before today (overdue)', ar: 'قبل اليوم (متأخرة)' },
  custom: { en: 'Custom range', ar: 'نطاق مخصص' },
};

export function presetLabel(preset: RangePreset, lang: string): string {
  const label = PRESET_LABELS[preset];
  return lang === 'ar' ? label.ar : label.en;
}

/** A local calendar day as `yyyy-MM-dd`. */
export function localDay(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Parses a local `yyyy-MM-dd` day; null for anything else. */
export function parseDay(value: string | null | undefined): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? '');
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(date.getTime()) ? null : date;
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

/** The inclusive days a range covers on the given date; open ends are null. */
export function resolveRange(
  range: DateRange | null | undefined,
  today: Date = new Date(),
): { from: string | null; to: string | null } {
  const day = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  switch (range?.preset) {
    case 'today':
      return { from: localDay(day), to: localDay(day) };
    case 'yesterday':
      return { from: localDay(addDays(day, -1)), to: localDay(addDays(day, -1)) };
    case 'last7':
      return { from: localDay(addDays(day, -6)), to: localDay(day) };
    case 'last30':
      return { from: localDay(addDays(day, -29)), to: localDay(day) };
    case 'thisMonth':
      return {
        from: localDay(new Date(day.getFullYear(), day.getMonth(), 1)),
        to: localDay(new Date(day.getFullYear(), day.getMonth() + 1, 0)),
      };
    case 'next7':
      return { from: localDay(day), to: localDay(addDays(day, 6)) };
    case 'overdue':
      return { from: null, to: localDay(addDays(day, -1)) };
    case 'custom':
      return {
        from: parseDay(range.from) ? range.from! : null,
        to: parseDay(range.to) ? range.to! : null,
      };
    default:
      return { from: null, to: null };
  }
}

export function toInstanceFilter(
  view: FieldActivityViewFilter,
  today = new Date(),
): InstanceFilter {
  const { from, to } = resolveRange(view.started, today);
  return {
    status: view.status,
    search: view.search,
    mine: view.mine,
    priority: view.priority,
    workflowId: view.workflowId,
    activityTypeCode: view.activityTypeCode,
    businessStatusCode: view.businessStatusCode,
    clusterCode: view.clusterCode,
    cbuCode: view.cbuCode,
    branchCode: view.branchCode,
    operationAreaCode: view.operationAreaCode,
    startedFrom: from,
    startedTo: to,
  };
}

export function toTaskFilter(view: TaskViewFilter, today = new Date()): TaskFilter {
  const { from, to } = resolveRange(view.due, today);
  return {
    status: view.status,
    search: view.search,
    mine: view.mine,
    priority: view.priority,
    workflowId: view.workflowId,
    activityTypeCode: view.activityTypeCode,
    businessStatusCode: view.businessStatusCode,
    clusterCode: view.clusterCode,
    cbuCode: view.cbuCode,
    branchCode: view.branchCode,
    operationAreaCode: view.operationAreaCode,
    dueFrom: from,
    dueTo: to,
  };
}

/**
 * The filter with its empty values left out — blank text, false, null, and a custom range with no day — and its keys
 * sorted, so two filters that select the same rows compare equal and a saved tab stores only what it narrows.
 */
export function compactFilter<F extends object>(filter: F): F {
  const entries = Object.entries(filter as Record<string, unknown>)
    .map(([key, value]): [string, unknown] => [
      key,
      typeof value === 'string' ? value.trim() : value,
    ])
    .filter(([, value]) => {
      if (value === null || value === undefined || value === false || value === '') return false;
      if (typeof value === 'object' && 'preset' in (value as DateRange)) {
        const range = value as DateRange;
        return range.preset !== 'custom' || !!range.from || !!range.to;
      }
      return true;
    })
    .map(([key, value]): [string, unknown] => {
      if (typeof value === 'object' && value && 'preset' in (value as DateRange)) {
        const range = value as DateRange;
        return [
          key,
          range.preset === 'custom'
            ? { preset: 'custom', from: range.from || null, to: range.to || null }
            : { preset: range.preset },
        ];
      }
      return [key, value];
    })
    .sort(([a], [b]) => a.localeCompare(b));
  return Object.fromEntries(entries) as F;
}

/**
 * Filters a saved tab does not keep. The workflow service stores only the filter keys it knows, and the business
 * status filter is not one of them, so it narrows the grid while chosen but is left out of a tab.
 */
export const UNSAVED_FILTER_KEYS: readonly string[] = ['businessStatusCode'];

/** The filter as a saved tab stores it: compacted, without the keys a tab does not keep. */
export function storedFilter<F extends object>(filter: F): F {
  const stored = compactFilter(filter) as Record<string, unknown>;
  for (const key of UNSAVED_FILTER_KEYS) delete stored[key];
  return stored as F;
}

/** Whether two filters are the same tab: only what a tab keeps is compared. */
export function sameFilter(a: object | null | undefined, b: object | null | undefined): boolean {
  return JSON.stringify(storedFilter(a ?? {})) === JSON.stringify(storedFilter(b ?? {}));
}
