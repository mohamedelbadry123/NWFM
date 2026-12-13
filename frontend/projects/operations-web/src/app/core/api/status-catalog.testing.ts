import {
  setStatusCatalog,
  type EngineStatus,
  type StatusFamily,
  type Tone,
} from './status-catalog';

const e = (
  family: StatusFamily,
  code: string,
  nameEn: string,
  nameAr: string,
  tone: Tone,
  order: number,
  flags: Partial<Pick<EngineStatus, 'isOpen' | 'isTerminal' | 'isSuccess'>> = {},
): EngineStatus => ({
  family,
  code,
  nameEn,
  nameAr,
  tone,
  isOpen: false,
  isTerminal: false,
  isSuccess: false,
  order,
  ...flags,
});

/** The catalog the API sends, for specs: the same entries as the backend's EngineStatusCatalog. */
export const TEST_STATUSES: EngineStatus[] = [
  e('work', 'Pending', 'Pending', 'قيد الانتظار', 'amber', 0, { isOpen: true }),
  e('work', 'Running', 'In progress', 'قيد التنفيذ', 'blue', 1),
  e('work', 'Suspended', 'Suspended', 'موقوف', 'amber', 2),
  e('work', 'Active', 'Active', 'نشط', 'violet', 3),
  e('work', 'Claimed', 'In hand', 'قيد العمل', 'violet', 4, { isOpen: true }),
  e('work', 'Preparing', 'Preparing', 'قيد التجهيز', 'slate', 5),
  e('work', 'Completed', 'Completed', 'مكتمل', 'green', 6, { isTerminal: true, isSuccess: true }),
  e('work', 'Skipped', 'Skipped', 'تم التخطي', 'slate', 7, { isTerminal: true }),
  e('work', 'Cancelled', 'Cancelled', 'ملغي', 'slate', 8, { isTerminal: true }),
  e('work', 'Failed', 'Failed', 'فشل', 'red', 9, { isTerminal: true }),
  e('map', 'Completed', 'Completed', 'مكتملة', 'green', 0),
  e('map', 'Active', 'Current', 'الحالية', 'violet', 1),
  e('map', 'Pending', 'Not reached', 'لم تبدأ', 'slate', 2),
  e('map', 'Stopped', 'Stopped', 'متوقفة', 'amber', 3),
  e('map', 'Failed', 'Failed', 'فاشلة', 'red', 4),
  e('taskTypeVisit', 'Active', 'Current', 'الحالي', 'blue', 0),
  e('taskTypeVisit', 'Historical', 'Finished', 'منتهٍ', 'slate', 1),
  e('taskTypeVisit', 'Unconfigured', 'Not configured', 'غير مُعدّ', 'amber', 2),
  e('taskTypeVisit', 'Unavailable', 'Unavailable', 'غير متوفر', 'slate', 3),
  e('assignment', 'unassigned', 'Unassigned', 'غير مسندة', 'slate', 0),
  e('assignment', 'assigned', 'Assigned', 'مسندة', 'blue', 1),
  e('assignment', 'team', 'FT assigned', 'مسندة لفريق', 'green', 2),
];

export function seedTestStatuses(): void {
  setStatusCatalog(TEST_STATUSES);
}
