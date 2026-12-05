import type { MappingTreePin, SourceReference, SourceDescriptor } from '../mapping/mapping.models';

export interface MoreInfoSelector extends MappingTreePin {
  mode: 'BusinessKey' | 'CorrelationKey' | 'InstanceLink';
  inputKey?: string;
  multipleMatches: 'Attention' | 'Latest';
}
export interface MoreInfoPlacement {
  row: number;
  column: number;
  span: number;
}
export interface MoreInfoField {
  placement?: MoreInfoPlacement | null;
  id: string;
  labelEn: string;
  labelAr: string;
  source: Omit<SourceReference, 'kind'> & { kind: SourceReference['kind'] | 'StepMetadata' };
  selector?: MoreInfoSelector;
}
export type MoreInfoSourceChoice = Omit<SourceDescriptor, 'reference'> & {
  reference: MoreInfoField['source'];
};
export interface MoreInfoSection {
  id: string;
  labelEn: string;
  labelAr: string;
  fields: MoreInfoField[];
}
export interface MoreInfoLayout {
  sections: MoreInfoSection[];
  treeRoot?: MappingTreePin;
}
export interface MoreInfoSnapshotField {
  placement?: MoreInfoPlacement | null;
  id: string;
  labelEn: string;
  labelAr: string;
  state: 'Available' | 'Missing' | 'Restricted' | 'Unavailable';
  value: unknown;
}
export interface MoreInfoSnapshot {
  state: 'Captured' | 'Unavailable';
  capturedAt: string | null;
  sections: { id: string; titleEn: string; titleAr: string; fields: MoreInfoSnapshotField[] }[];
}
export interface TaskTypeMoreInfo {
  taskTypeId: string;
  taskTypeExecutionId: string;
  taskTypeName: string;
  taskTypeNodeKey: string;
  state: 'Active' | 'Historical' | 'Unconfigured' | 'Unavailable';
  sections: MoreInfoSnapshot['sections'];
  executionStatus: string;
  startedAt: string;
  endedAt: string | null;
}

export function moveItem<T>(items: T[], index: number, offset: number): T[] {
  const destination = index + offset;
  if (index < 0 || index >= items.length || destination < 0 || destination >= items.length)
    return items;
  const copy = [...items];
  const [item] = copy.splice(index, 1);
  copy.splice(destination, 0, item);
  return copy;
}
