/** Contracts of the operations host (`/api/operations/...`). Enums arrive as strings. */

export interface OrgLocation {
  clusterCode: string | null;
  cbuCode: string | null;
  branchCode: string | null;
  operationAreaCode: string | null;
}

export interface OperationsWorkflowCount {
  definitionId: string;
  name: string;
  nameAr: string | null;
  active: number;
  completed: number;
}

export interface OperationsSummary {
  activeInstances: number;
  completedInstances: number;
  startedByMe: number;
  openTasks: number;
  availableToMe: number;
  claimedByMe: number;
  overdue: number;
  workflows: OperationsWorkflowCount[];
}

export interface OperationsStartLocation {
  level: string;
  code: string;
  nameEn: string | null;
  nameAr: string | null;
  location: OrgLocation;
}

export interface OperationsWorkflow {
  id: string;
  name: string;
  nameAr: string | null;
  definitionKey: string | null;
  versionId: string;
  versionNumber: number;
  canStart: boolean;
  startLocations: OperationsStartLocation[];
  /** The Field Activity Type the workflow declares; creating a field activity picks the type first. */
  fieldActivityTypeId?: string | null;
  fieldActivityCode?: string | null;
}

export type InstanceStatusFilter = 'active' | 'completed' | 'closed' | 'all';

export interface OperationsCurrentStep {
  workItemId: string;
  instanceId: string;
  stepName: string;
  phase: string | null;
  status: string;
  assignedGroup: string | null;
  claimedByUserId: string | null;
  claimedByName: string | null;
  dueAt: string | null;
  overdue: boolean;
  claimedByMe: boolean;
  eligible: boolean;
  /** A field team holding the step; only its users may act while it is set. */
  assignedTeamId?: string | null;
  assignedTeamName?: string | null;
  /** The step is completed through a Form Engine form. */
  hasForm?: boolean;
  /** The step's status, as the published workflow's rules set it; absent when none is configured. */
  businessStatus?: BusinessStatus | null;
}

/** A business status the workflow runtime sets on a field activity, a Task Type or a step (a tenant lookup). */
export interface BusinessStatus {
  id?: string;
  code: string;
  nameEn: string;
  nameAr: string;
}

export interface OperationsInstanceRow {
  id: string;
  definitionId: string;
  workflowName: string;
  status: string;
  reference: string | null;
  startedAt: string;
  completedAt: string | null;
  startedByUserId: string | null;
  startedByName: string | null;
  location: OrgLocation;
  activeSteps: string[];
  currentSteps: OperationsCurrentStep[];
  priority: InstancePriority;
  departmentCode: string | null;
  dueAt: string | null;
  /** The Field Activity Type of the request's main workflow version. */
  activityTypeCode: string | null;
  /** The field activity's status, as the workflow runtime last set it. */
  businessStatus?: BusinessStatus | null;
}

export type InstancePriority = 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT';

/** The query the Field activities grid sends; empty values are left out. Dates are local `yyyy-MM-dd`. */
export interface InstanceFilter {
  status: InstanceStatusFilter;
  search?: string;
  mine?: boolean;
  priority?: InstancePriority | null;
  workflowId?: string | null;
  activityTypeCode?: string | null;
  /** An Activity status code: requests whose status the workflow last set to it. */
  businessStatusCode?: string | null;
  clusterCode?: string | null;
  cbuCode?: string | null;
  branchCode?: string | null;
  operationAreaCode?: string | null;
  startedFrom?: string | null;
  startedTo?: string | null;
}

export type TaskStatusFilter = 'open' | 'completed' | 'all';

/** One task (work item) and the field activity — the root request — it belongs to. */
export interface OperationsTaskRow {
  workItemId: string;
  /** The execution holding the task: the request itself, or a sub-workflow of it. */
  instanceId: string;
  /** The field activity (root request). */
  rootInstanceId: string;
  definitionId: string;
  workflowName: string;
  /** The sub-workflow's name; null for the request's own steps. */
  executionName: string | null;
  reference: string | null;
  requestStatus: string;
  priority: InstancePriority;
  departmentCode: string | null;
  location: OrgLocation;
  stepName: string;
  phase: string | null;
  status: string;
  assignedGroup: string | null;
  claimedByUserId: string | null;
  claimedByName: string | null;
  assignedTeamId: string | null;
  assignedTeamName: string | null;
  dueAt: string | null;
  overdue: boolean;
  claimedByMe: boolean;
  eligible: boolean;
  hasForm: boolean;
  createdAt: string;
  completedAt: string | null;
  completedByName: string | null;
  actionTaken: string | null;
  /** The Field Activity Type of the field activity the task belongs to. */
  activityTypeCode: string | null;
  /** The step's status, as the published workflow's rules set it. */
  businessStatus?: BusinessStatus | null;
  /** The field activity's status, as the workflow runtime last set it. */
  requestBusinessStatus?: BusinessStatus | null;
}

/** The query the Tasks page sends; empty values are left out. Dates are local `yyyy-MM-dd`. */
export interface TaskFilter {
  status: TaskStatusFilter;
  search?: string;
  mine?: boolean;
  workflowId?: string | null;
  activityTypeCode?: string | null;
  /** A Step status code: tasks whose step the workflow last set to it. */
  businessStatusCode?: string | null;
  priority?: InstancePriority | null;
  clusterCode?: string | null;
  cbuCode?: string | null;
  branchCode?: string | null;
  operationAreaCode?: string | null;
  dueFrom?: string | null;
  dueTo?: string | null;
}

/** A date filter as a grid keeps it: a moving preset, or a custom range of local `yyyy-MM-dd` days. */
export type RangePreset =
  'today' | 'yesterday' | 'last7' | 'last30' | 'thisMonth' | 'next7' | 'overdue' | 'custom';

export interface DateRange {
  preset: RangePreset;
  from?: string | null;
  to?: string | null;
}

/** The filters shared by both grids, as the caption and a saved tab hold them. */
interface ViewFilterBase {
  search?: string;
  mine?: boolean;
  priority?: InstancePriority | null;
  workflowId?: string | null;
  activityTypeCode?: string | null;
  /** A business status code from the managed catalog: Activity statuses or Step statuses, by grid. */
  businessStatusCode?: string | null;
  clusterCode?: string | null;
  cbuCode?: string | null;
  branchCode?: string | null;
  operationAreaCode?: string | null;
}

/** The Field activities grid's filters; `started` is when the request started. */
export interface FieldActivityViewFilter extends ViewFilterBase {
  status: InstanceStatusFilter;
  started?: DateRange | null;
}

/** The Tasks grid's filters; `due` is when the task is due. */
export interface TaskViewFilter extends ViewFilterBase {
  status: TaskStatusFilter;
  due?: DateRange | null;
}

export type SavedViewPage = 'field-activities' | 'tasks';

/** A tab the operator saved: its names and the grid filters it opens with. */
export interface SavedView<F = Record<string, unknown>> {
  id: string;
  page: SavedViewPage;
  nameEn: string;
  nameAr: string | null;
  filter: F;
  sortOrder: number;
}

/** A request's main data, as shown and edited. */
export interface OperationsMainData {
  instanceId: string;
  status: string;
  reference: string | null;
  location: OrgLocation;
  departmentCode: string | null;
  departmentNameEn: string | null;
  departmentNameAr: string | null;
  priority: InstancePriority;
  dueAt: string | null;
  notes: string | null;
  latitude: number | null;
  longitude: number | null;
  address: string | null;
  /** Active, the main request, and the caller may manage requests. */
  editable: boolean;
}

/** What starting or editing a request sends beyond its location. */
export interface MainDataFields {
  reference: string | null;
  departmentCode: string | null;
  priority: InstancePriority;
  dueAt: string | null;
  notes: string | null;
  latitude: number | null;
  longitude: number | null;
  address: string | null;
}

/** A field team that may hold a step. */
export interface OperationsEligibleTeam {
  id: string;
  name: string;
  mobile: string | null;
  openTasks: number;
}

/** One task of a bulk team action, with its own request id so a retried batch never applies twice. */
export interface BulkTaskItem {
  workItemId: string;
  requestId: string;
}

/** What a bulk team action did to one task. */
export interface BulkTaskResult {
  workItemId: string;
  succeeded: boolean;
  error: string | null;
}

export interface OperationsCandidate {
  userId: string | null;
  name: string;
  source: string;
}

export interface OperationsTaskAudience {
  workItemId: string;
  instanceId: string;
  stepName: string;
  status: string;
  assignedGroup: string | null;
  claimedByUserId: string | null;
  claimedByName: string | null;
  candidates: OperationsCandidate[];
  assignedTeamId?: string | null;
  assignedTeamName?: string | null;
}

export interface TaskOutcome {
  outcomeKey: string;
  name: string;
  nameAr: string | null;
  description: string | null;
  sortOrder: number;
  requiresComment: boolean;
  isDefault: boolean;
  isActive: boolean;
}

export interface TaskField {
  key: string;
  labelEn: string;
  labelAr: string;
  type:
    'text' | 'textarea' | 'number' | 'date' | 'email' | 'checkbox' | 'boolean' | 'select' | 'yesno';
  required: boolean;
  options: string[] | null;
  /** Labelled options of a Form Engine choice field; `options` holds the same values. */
  choices?: { value: string; labelEn: string; labelAr: string }[];
}

export interface WorkItem {
  id: string;
  workflowInstanceId: string;
  activityInstanceId: string;
  assignmentGroupId: string;
  assignmentGroupName: string | null;
  claimedByUserId: string | null;
  claimedAt: string | null;
  completedByUserId: string | null;
  completedAt: string | null;
  dueAt: string | null;
  status: string;
  actionTaken: string | null;
  commentText: string | null;
  createdAt: string;
  currentStepNameEn: string | null;
  currentStepNameAr: string | null;
  remainingSlaMinutes: number | null;
  availableOutcomes: TaskOutcome[] | null;
  formFields: TaskField[] | null;
  formValues: Record<string, unknown> | null;
  instructionsEn: string | null;
  instructionsAr: string | null;
  selectedForm: {
    formId: string;
    versionNo: number;
    schemaJson: string | null;
    visitId: string | null;
    stepId: string | null;
  } | null;
  formVisitId: string | null;
  /** Multi-step forms: every submitted visit, with the schema it was filled against. */
  formHistory?: FormVisit[] | null;
  formSteps?: { id: string; formId: string; versionNo: number; name: string }[] | null;
  activeFormStepId?: string | null;
  mappingSnapshot?: StepMappingSnapshot | null;
}

/** One submitted visit of a step's form. */
export interface FormVisit {
  visitId: string;
  stepId: string;
  formId: string;
  versionNo: number;
  submissionId: string;
  submittedAt: string;
  ruleId: string | null;
  destination: { kind: string; target: string | null } | null;
  answers: Record<string, unknown>;
  schemaJson: string | null;
}

export interface StepMappingValue {
  formStepId: string;
  formId: string;
  formVersion: number;
  fieldKey: string;
  mode: 'ReadOnly' | 'Prefill' | string;
  value: unknown;
}

export interface StepMappingSnapshot {
  invocationId: string;
  visitId: string;
  status: string;
  values: StepMappingValue[];
}

export interface WorkspaceTask {
  task: WorkItem;
  canAct: boolean;
  disabledReason: string | null;
  completionBlocked: boolean;
}

export interface WorkspaceActivity {
  id: string;
  nodeKey: string;
  name: string;
  type: string;
  status: string;
  phase: string | null;
  startedAt: string;
  completedAt: string | null;
  dueAt: string | null;
  departmentCode: string | null;
  fieldActivityCode: string | null;
  tasks: WorkspaceTask[];
  assignedGroup: string | null;
  /** A Task Type's or a step's status, as the published workflow's rules set it. */
  businessStatus?: BusinessStatus | null;
  /** Task Types (`MainActivity`) only: the More Info the workflow publishes for this visit. */
  moreInfo?: TaskTypeMoreInfo | null;
  /** Task Types only: whether this visit is still in progress. */
  isCurrentTaskType?: boolean | null;
  /** Task Types only: the steps waiting inside it right now, sub-workflows included. */
  currentSteps?: TaskTypeCurrentStep[] | null;
}

/** A step waiting inside a Task Type, with the work items that hold it. */
export interface TaskTypeCurrentStep {
  instanceId: string;
  stepExecutionId: string;
  nodeKey: string;
  name: string;
  status: string;
  businessStatus?: BusinessStatus | null;
  workItemIds: string[];
}

export interface MoreInfoPlacement {
  row: number;
  column: number;
  span: number;
}

/**
 * One More Info value. The workflow decides which fields exist, so the client renders whatever
 * arrives: `value` is any JSON, read only when `state` is `Available`.
 */
export interface MoreInfoField {
  id: string;
  labelEn: string;
  labelAr: string;
  state: 'Available' | 'Missing' | 'Restricted' | 'Unavailable';
  value: unknown;
  placement?: MoreInfoPlacement | null;
}

export interface MoreInfoSection {
  id: string;
  titleEn: string;
  titleAr: string;
  fields: MoreInfoField[];
}

/** The More Info panel of one Task Type visit. */
export interface TaskTypeMoreInfo {
  taskTypeId: string;
  taskTypeExecutionId: string;
  taskTypeName: string;
  taskTypeNodeKey: string;
  state: 'Active' | 'Historical' | 'Unconfigured' | 'Unavailable';
  sections: MoreInfoSection[];
  executionStatus: string;
  startedAt: string;
  endedAt: string | null;
}

export interface WorkspaceExecution {
  id: string;
  parentInstanceId: string | null;
  parentActivityInstanceId: string | null;
  name: string;
  status: string;
  activities: WorkspaceActivity[];
  /** The execution's status; on the root this is the field activity's status. */
  businessStatus?: BusinessStatus | null;
}

export interface WorkspaceHistory {
  id: string;
  instanceId: string;
  type: string;
  nodeKey: string | null;
  actorId: string | null;
  actorName: string | null;
  occurredAt: string;
  payloadJson: string | null;
}

export interface WorkspaceLocationPart {
  level: string;
  code: string;
  nameEn: string | null;
  nameAr: string | null;
}

export interface InstanceDetail {
  id: string;
  location: WorkspaceLocationPart[];
  tree: WorkspaceExecution[];
  history: WorkspaceHistory[];
}

export type LiveGraphRuntimeStatus = 'Completed' | 'Active' | 'Failed' | 'Pending';

export interface LiveGraphNode {
  nodeKey: string;
  activityType: string;
  name: string;
  x: number;
  y: number;
  runtimeStatus: LiveGraphRuntimeStatus;
}

export interface LiveGraphEdge {
  fromNodeKey: string;
  toNodeKey: string;
  isDefault: boolean;
}

export interface LiveGraph {
  currentNodeKey: string;
  instanceStatus: string;
  nodes: LiveGraphNode[];
  edges: LiveGraphEdge[];
}

/** The `{ code, message }` body every failed operations call returns. */
export interface ApiError {
  code?: string;
  message?: string;
}
