import { WorkflowJoinStatusComponent } from './workflow-join-status.component';
import {
  updateStatusRule,
  type TransitionStatusEffect,
  type JoinStatusDecision,
} from './business-status-rules';
import { WorkflowStatusSelectComponent } from './workflow-status-select.component';
import { WorkflowMoreInfoEditorComponent } from '../more-info/workflow-more-info-editor.component';
import type { MoreInfoLayout } from '../more-info/more-info.models';
import { WorkflowPropertySectionComponent } from './workflow-property-section.component';
import { workflowElementLabel, workflowIssueLabel } from './workflow-element-presentation';
import { WorkflowDesignDiagnostics } from './workflow-design-diagnostics';
import { WorkflowFormActionsComponent } from '../workspace/workflow-form-actions.component';
import {
  WorkflowRoutingEditorComponent,
  RoutingEditorChange,
  conditionSourceConnection,
} from './workflow-routing-editor.component';
import {
  WorkflowRoutingService,
  RoutingContext,
  RoutingConfiguration,
  isRoutingGate,
  newConditionRouting,
  routingDefaults,
} from './workflow-routing.service';
import { EdgeOrder, edgeOrders } from './workflow-routing-order';
import { WorkflowRoutingSimulationComponent } from './workflow-routing-simulation.component';
import { WorkflowRoutingOutputsComponent } from './workflow-routing-outputs.component';
import { WorkflowRoleAssignmentComponent } from './workflow-role-assignment.component';
import { WorkflowDesignerContextComponent } from './workflow-designer-context.component';
import { NgComponentOutlet, NgTemplateOutlet } from '@angular/common';
import { A11yModule } from '@angular/cdk/a11y';
import { WorkflowHierarchyPaletteComponent } from './workflow-hierarchy-palette.component';
import { activityFormSteps } from '../workspace/workflow-form-routing.types';
import {
  ActivityClassification,
  PinnedForm,
  isClassified,
  pinFormToStep,
  replacesFormWithRules,
} from '../workspace/workflow-activity-form-pin';
import type { FormEditorContext } from '../workspace/workflow-embedded-form-editor.component';
import type { ActivityForm } from '../workspace/workflow-activity-forms.service';
import { AuthStore } from '@core/auth/auth.store';
import { ADMINISTRATOR_ROLE, PERMISSIONS } from '@core/auth/permissions';
import { WorkflowChildPreviewComponent } from './workflow-child-preview.component';
import { WorkflowTaskPaletteComponent } from './workflow-task-palette.component';
import {
  WorkflowActivitySlaComponent,
  SlaManageRequest,
} from '../workspace/workflow-activity-sla.component';
import {
  WorkflowSlaEditorComponent,
  SlaEditorRequest,
} from '../workspace/workflow-sla-editor.component';
import {
  WorkflowActivityFormsComponent,
  ActivityFormPreviewRequest,
} from '../workspace/workflow-activity-forms.component';
import { WorkflowFormPreviewComponent } from '../workspace/workflow-form-preview.component';
import type { SlaRule } from '../workspace/workflow-sla-rules.service';
import {
  afterNextRender,
  Injector,
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  untracked,
  DestroyRef,
  ElementRef,
  HostListener,
  inject,
  Input,
  OnDestroy,
  OnInit,
  signal,
  TemplateRef,
  Type,
  ViewChild,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ReactiveFormsModule, FormBuilder, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { highlightXml } from './workflow-xml-highlight';
import { WORKFLOW_MAPPING_HOST, type WorkflowMappingHost } from '../mapping/mapping-host';
import { WorkflowStepMappingComponent } from '../mapping/workflow-step-mapping.component';
import { toLocalDateTime, toUtcDateTime } from './workflow-date.util';
import { WorkflowIntegrationEditorComponent } from '../integrations/workflow-integration-editor.component';
import { WorkflowBusinessActivityComponent } from '../workspace/workflow-business-activity.component';
import { WorkflowLocationComponent } from '../workspace/workflow-location.component';
import {
  ChildOutline,
  WorkspaceSettings,
  ReferenceItem,
  normalizeWorkspaceSettings,
  hasRequiredClassification,
  hasRequiredLocation,
  WorkflowWorkspaceService,
  WorkspaceWorkflow,
} from '../workspace/workflow-workspace.service';
import { WorkflowVariableEditorComponent } from './workflow-variable-editor.component';
import {
  takeUntil,
  catchError,
  map,
  of,
  debounceTime,
  defer,
  EMPTY,
  finalize,
  firstValueFrom,
  Observable,
  Subject,
  switchMap,
  throwError,
} from 'rxjs';
import {
  canvasWorldSize,
  layoutWorkflowGraph,
  mapCanvasIdsToActivities,
  nodesAreCollapsed,
} from './workflow-canvas-layout';
import { isRedirectOutcome, REDIRECT_OUTCOME_KEY } from './workflow-outcome.util';
import { workflowApiErrorMessage } from '../workflow-api-error';
import { WorkflowVersionsService } from '../workflow-versions.service';
import { WorkflowDefinitionsService } from '../workflow-definitions.service';
import { WorkflowActionsCatalogService } from '../workflow-actions-catalog.service';
import { WorkflowBindingsService } from '../workflow-bindings.service';
import { WorkflowSlaPoliciesService } from '../workflow-sla-policies.service';
import type { ActivityDefinitionDto } from '@shared/models/models/Workflow/Application/DTOs/activity-definition-dto';
import type { WorkflowVersionDetailDto } from '@shared/models/models/Workflow/Application/DTOs/workflow-version-detail-dto';
import type { WorkflowVersionDto } from '@shared/models/models/Workflow/Application/DTOs/workflow-version-dto';
import type { WorkflowActionCatalogEntryDto } from '@shared/models/models/Workflow/Application/DTOs/workflow-action-catalog-entry-dto';
import type { WorkflowAssignmentGroupDto } from '@shared/models/models/Workflow/Application/DTOs/workflow-assignment-group-dto';
import type { SlaPolicyDto } from '@shared/models/models/Workflow/Application/DTOs/sla-policy-dto';
import { ToastService } from '@core/notifications/toast.service';
import { ThemeService } from '@core/theme/theme.service';
import { LocaleService } from '@core/i18n/locale.service';

// ── Canvas data types ────────────────────────────────────────────────────────

export type NodeType =
  | 'Start'
  | 'UserTask'
  | 'MainActivity'
  | 'ExclusiveGateway'
  | 'InclusiveGateway'
  | 'ServiceTask'
  | 'ScriptTask'
  | 'Timer'
  | 'WaitEvent'
  | 'NotificationTask'
  | 'ParallelGateway'
  | 'JoinGateway'
  | 'CallActivity'
  | 'End';

export type FormFieldType = 'text' | 'textarea' | 'number' | 'date' | 'select';

export interface FormFieldRow {
  id: string;
  key: string;
  labelEn: string;
  labelAr: string;
  type: FormFieldType;
  required: boolean;
  options?: string;
}

export type TimerTypeOption = 'DueDate' | 'Duration' | 'ExternalSignal';
export type NotificationFailurePolicyOption = 'Continue' | 'Retry' | 'FailWorkflow';
export type InspectorTab =
  | 'general'
  | 'assignment'
  | 'outcomes'
  | 'sla'
  | 'data'
  | 'form'
  | 'actions'
  | 'values'
  | 'advanced';
export type BottomTab = 'variables' | 'validation' | 'simulation';

export interface CanvasOutcome {
  id: string;
  key: string;
  label: string;
  labelAr: string;
  description: string;
  descriptionAr: string;
  sortOrder: number;
  isDefault: boolean;
  requiresComment: boolean;
  requiresAttachment: boolean;
  isActive: boolean;
  resultValue: string;
}

export interface CanvasAction {
  id: string;
  actionKey: string;
  executionTrigger: string;
  outcomeKey: string;
  conditionExpression: string;
  sequence: number;
  inputMappingJson: string;
  outputMappingJson: string;
  failurePolicy: string;
  retryCount: number;
  retryDelaySeconds: number;
  timeoutSeconds: number;
  isActive: boolean;
}

export interface CanvasVariable {
  id: string;
  variableKey: string;
  name: string;
  nameAr: string;
  dataType:
    'String' | 'Number' | 'Integer' | 'Decimal' | 'Boolean' | 'Date' | 'DateTime' | 'Guid' | 'Json';
  defaultValue: string;
  isRequired: boolean;
  isSensitive: boolean;
  description: string;
  descriptionAr: string;
}

export interface CanvasNode {
  /** Canvas-only user intent; not an executable activity setting. */
  automaticConditionSourceSuppressed?: boolean;
  id: string;
  nodeKey: string;
  type: NodeType;
  name: string;
  nameAr: string;
  actionKey: string;
  assignmentKey: string;
  assignmentGroupId: string;
  assignmentPurpose: string;
  configurationJson: string;
  x: number;
  y: number;
  outcomes: CanvasOutcome[];
  actions: CanvasAction[];
}

export interface CanvasEdge {
  /** Designer ownership only; never included in executable XML. */
  automaticConditionSource?: { conditionNodeKey: string; sourceNodeKey: string };
  id: string;
  fromNodeId: string;
  toNodeId: string;
  transitionKey: string;
  labelEn: string;
  labelAr: string;
  descriptionEn: string;
  outcomeKey: string;
  conditionExpression: string;
  isDefault: boolean;
  priority: number;
}

export interface CanvasState {
  workspace?: WorkspaceSettings;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  variables: CanvasVariable[];
}

type DesignerHistory = CanvasState & {
  statusRules?: WorkspaceSettings['businessStatusRules'];
  taskLayouts?: WorkspaceSettings['taskTypeMoreInfo'];
};

// ── Node dimensions ──────────────────────────────────────────────────────────
const NODE_W = 210;
const NODE_H = 84;
const GATEWAY_R = 34;

// ── XML builder ──────────────────────────────────────────────────────────────
export function buildNWFMXml(state: CanvasState): string {
  const nodes = state.nodes
    .map((n) => {
      const attrs = [
        `nodeKey="${n.nodeKey}"`,
        `type="${n.type}"`,
        `name="${escXml(n.name)}"`,
        n.nameAr ? `nameAr="${escXml(n.nameAr)}"` : '',
        n.actionKey ? `actionKey="${escXml(n.actionKey)}"` : '',
        n.assignmentKey ? `assignmentKey="${escXml(n.assignmentKey)}"` : '',
        n.assignmentGroupId ? `assignmentGroupId="${escXml(n.assignmentGroupId)}"` : '',
        n.assignmentPurpose ? `assignmentPurpose="${escXml(n.assignmentPurpose)}"` : '',
        n.configurationJson ? `configurationJson="${escXml(n.configurationJson)}"` : '',
        `positionX="${Math.round(n.x)}"`,
        `positionY="${Math.round(n.y)}"`,
      ]
        .filter(Boolean)
        .join(' ');

      const outcomeLines = (n.outcomes ?? []).map((o) => {
        const oAttrs = [
          `key="${escXml(o.key)}"`,
          `name="${escXml(o.label)}"`,
          o.labelAr ? `nameAr="${escXml(o.labelAr)}"` : '',
          `order="${o.sortOrder}"`,
          o.isDefault ? 'isDefault="true"' : '',
          o.requiresComment ? 'requiresComment="true"' : '',
          o.requiresAttachment ? 'requiresAttachment="true"' : '',
          o.resultValue ? `resultValue="${escXml(o.resultValue)}"` : '',
        ]
          .filter(Boolean)
          .join(' ');
        return `        <Outcome ${oAttrs} />`;
      });

      const actionLines = (n.actions ?? [])
        .filter((a) => a.isActive !== false)
        .map((a) => {
          const aAttrs = [
            `key="${escXml(a.actionKey)}"`,
            `trigger="${escXml(a.executionTrigger)}"`,
            `sequence="${a.sequence}"`,
            a.outcomeKey ? `outcomeKey="${escXml(a.outcomeKey)}"` : '',
            a.conditionExpression ? `condition="${escXml(a.conditionExpression)}"` : '',
            a.failurePolicy ? `failurePolicy="${escXml(a.failurePolicy)}"` : '',
            a.retryCount ? `retryCount="${a.retryCount}"` : '',
            a.retryDelaySeconds ? `retryDelaySeconds="${a.retryDelaySeconds}"` : '',
            a.timeoutSeconds ? `timeoutSeconds="${a.timeoutSeconds}"` : '',
            a.inputMappingJson ? `inputMapping="${escXml(a.inputMappingJson)}"` : '',
            a.outputMappingJson ? `outputMapping="${escXml(a.outputMappingJson)}"` : '',
          ]
            .filter(Boolean)
            .join(' ');
          return `        <Action ${aAttrs} />`;
        });

      const assignmentLines =
        n.assignmentGroupId || n.assignmentKey
          ? [
              `        <AssignmentRule assigneeType="AssignmentGroup"${n.assignmentGroupId ? ` assignmentGroupId="${escXml(n.assignmentGroupId)}"` : ''}${n.assignmentKey ? ` assignmentKey="${escXml(n.assignmentKey)}"` : ''}${n.assignmentPurpose ? ` assignmentPurpose="${escXml(n.assignmentPurpose)}"` : ''} />`,
            ]
          : [];

      const hasChildren =
        outcomeLines.length > 0 || actionLines.length > 0 || assignmentLines.length > 0;
      if (!hasChildren) return `    <Activity ${attrs} />`;

      const children: string[] = [];
      if (assignmentLines.length > 0) {
        children.push(assignmentLines.join('\n'));
      }
      if (outcomeLines.length > 0) {
        children.push(`      <Outcomes>\n${outcomeLines.join('\n')}\n      </Outcomes>`);
      }
      if (actionLines.length > 0) {
        children.push(`      <Actions>\n${actionLines.join('\n')}\n      </Actions>`);
      }
      return `    <Activity ${attrs}>\n${children.join('\n')}\n    </Activity>`;
    })
    .join('\n');

  const transitions = state.edges
    .map((e) => {
      const from = state.nodes.find((n) => n.id === e.fromNodeId);
      const to = state.nodes.find((n) => n.id === e.toNodeId);
      if (!from || !to) return '';
      const attrs = [
        `key="${e.transitionKey}"`,
        `from="${from.nodeKey}"`,
        `to="${to.nodeKey}"`,
        e.isDefault ? 'isDefault="true"' : '',
        e.outcomeKey && e.outcomeKey !== e.transitionKey
          ? `outcomeKey="${escXml(e.outcomeKey)}"`
          : '',
        e.conditionExpression ? `condition="${escXml(e.conditionExpression)}"` : '',
        e.labelEn ? `label="${escXml(e.labelEn)}"` : '',
        e.labelAr ? `labelAr="${escXml(e.labelAr)}"` : '',
        `priority="${e.priority}"`,
      ]
        .filter(Boolean)
        .join(' ');
      return `    <Transition ${attrs} />`;
    })
    .filter(Boolean)
    .join('\n');

  const variableLines = (state.variables ?? [])
    .map((v) => {
      const attrs = [
        `key="${escXml(v.variableKey)}"`,
        v.name ? `name="${escXml(v.name)}"` : '',
        v.nameAr ? `nameAr="${escXml(v.nameAr)}"` : '',
        `dataType="${v.dataType}"`,
        v.defaultValue ? `defaultValue="${escXml(v.defaultValue)}"` : '',
        v.isRequired ? 'isRequired="true"' : '',
        v.isSensitive ? 'isSensitive="true"' : '',
        v.description ? `description="${escXml(v.description)}"` : '',
        v.descriptionAr ? `descriptionAr="${escXml(v.descriptionAr)}"` : '',
      ]
        .filter(Boolean)
        .join(' ');
      return `    <Variable ${attrs} />`;
    })
    .join('\n');

  const variablesBlock = variableLines ? `  <Variables>\n${variableLines}\n  </Variables>\n` : '';

  return `<?xml version="1.0" encoding="utf-8"?>
<WorkflowDefinition xmlns="https://privora.io/workflow/v1"${state.workspace ? ` workspaceJson="${escXml(JSON.stringify(state.workspace))}"` : ''}>
  <Activities>
${nodes}
  </Activities>
  <Transitions>
${transitions}
  </Transitions>
${variablesBlock}</WorkflowDefinition>`;
}

function escXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

// ── Component ────────────────────────────────────────────────────────────────

export interface ChildEditorContext {
  definitionId: string;
  versionId: string;
  changed: (versionId: string) => void;
  close: () => void;
  save?: () => Promise<void>;
  moreInfoRequested?: boolean;
  showMoreInfo?: () => void;
  parentName?: string;
  /**
   * The Department and Field Activity Type of the Task Type Step this child belongs to (or of its main workflow).
   * A child workflow cannot store its own, so new Steps and the forms made for them inherit this.
   */
  classification?: ActivityClassification;
  /**
   * Set by the child designer: settles every unsaved editor inside it before it is closed or left — each dirty
   * form window offers Save draft, Discard or Keep editing. Resolves false to keep editing.
   */
  resolveLeave?: () => Promise<boolean>;
  /** Set by the child designer: whether a form editor inside it, at any depth, has unsaved changes. */
  hasDirtyForms?: () => boolean;
  /** The pinned MAIN workflow of the tree this child belongs to, read when needed because versions can be cloned. */
  treeRoot?: () => { definitionId: string; versionId: string };
  /** Saves the parent designer's draft (and its own ancestors) so the server sees the whole current tree. */
  ensureSaved?: () => Promise<void>;
}
/**
 * A retained editor window: a child workflow's designer, or the form editor opened from a Step. Both share the
 * minimize, maximize, dock and focus behaviour; a form window is keyed `form:<node id>` and carries its own
 * component and context instead of an `editorContext`.
 */
interface ChildEditorWindow {
  nodeId: string;
  trigger?: HTMLElement;
  taskTypeId: string | undefined;
  name: string;
  minimized: boolean;
  maximized: boolean;
  /** Absent for a child workflow, which renders the designer itself. */
  component?: Type<unknown>;
  formContext?: FormEditorContext;
  inputs: { editorContext?: ChildEditorContext } & Record<string, unknown>;
}

@Component({
  selector: 'app-workflow-designer',
  standalone: true,
  providers: [
    WorkflowDesignDiagnostics,
    {
      provide: WORKFLOW_MAPPING_HOST,
      useFactory: () => inject(WorkflowDesignerComponent).mappingHost,
    },
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    NgComponentOutlet,
    NgTemplateOutlet,
    A11yModule,
    WorkflowHierarchyPaletteComponent,
    WorkflowRoleAssignmentComponent,
    WorkflowDesignerContextComponent,
    WorkflowFormActionsComponent,
    WorkflowRoutingEditorComponent,
    WorkflowPropertySectionComponent,
    WorkflowMoreInfoEditorComponent,
    WorkflowStatusSelectComponent,
    WorkflowJoinStatusComponent,
    WorkflowRoutingSimulationComponent,
    WorkflowRoutingOutputsComponent,
    WorkflowChildPreviewComponent,
    WorkflowTaskPaletteComponent,
    WorkflowActivitySlaComponent,
    WorkflowSlaEditorComponent,
    WorkflowActivityFormsComponent,
    WorkflowFormPreviewComponent,
    ReactiveFormsModule,
    TranslateModule,
    RouterLink,
    WorkflowIntegrationEditorComponent,
    WorkflowStepMappingComponent,
    WorkflowVariableEditorComponent,
    WorkflowBusinessActivityComponent,
    WorkflowLocationComponent,
  ],
  templateUrl: './workflow-designer.component.html',
  styleUrls: ['./workflow-designer.component.css', './workflow-authoring.css'],
})
export class WorkflowDesignerComponent implements OnInit, OnDestroy {
  @Input() editorContext?: ChildEditorContext;
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);
  private readonly workspaceApi = inject(WorkflowWorkspaceService);
  protected readonly hierarchical = computed(() =>
    [3, 4].includes(this.workspace()?.designerVersion ?? 0),
  );
  protected readonly paletteView = signal<'elements' | 'outline'>('elements');
  protected readonly routingV4 = computed(() => this.workspace()?.designerVersion === 4);
  private readonly routingApi = inject(WorkflowRoutingService);
  protected readonly routingContext = signal<RoutingContext | null>(null);
  protected readonly routingProblem = signal('');
  protected readonly routingBusy = signal(false);
  protected readonly routingPreview = signal<{
    canUpgrade: boolean;
    conditionsAdded: number;
    revision: string;
    diagnostics: { message: string }[];
  } | null>(null);
  protected readonly isRoutingGate = isRoutingGate;
  private readonly diagnostics = inject(WorkflowDesignDiagnostics);
  protected readonly checkState = this.diagnostics.state;
  protected readonly routingGroupNodes = computed(() => {
    const selected = this.selectedNode();
    const result = new Set<string>();
    if (selected?.type !== 'JoinGateway') return result;
    const fork = this.nodes().find(
      (n) =>
        ['ParallelGateway', 'InclusiveGateway'].includes(n.type) &&
        (
          this.parseConfig(n.configurationJson || '{}')['routing'] as
            { joinNodeKey?: string } | undefined
        )?.joinNodeKey === selected.nodeKey,
    );
    if (!fork) return result;
    const pending = [fork.id];
    while (pending.length) {
      const id = pending.pop()!;
      if (result.has(id)) continue;
      result.add(id);
      if (id !== selected.id)
        this.edges()
          .filter((e) => e.fromNodeId === id)
          .forEach((e) => pending.push(e.toNodeId));
    }
    return result;
  });
  private readonly checkEdits = new Subject<void>();
  private readonly checkCancelled = new Subject<void>();
  protected readonly pendingConnection = signal<{ sourceId: string; targetId: string } | null>(
    null,
  );
  protected readonly issuesReviewed = signal(false);
  protected reviewIssues(): void {
    this.issuesReviewed.set(true);
    this.bottomTab.set('validation');
    this.showBottomDrawer.set(true);
  }
  protected retryDesignCheck(): void {
    this.checkCancelled.next();
    this.checkState.set('checking');
    this.checkEdits.next();
  }
  protected friendlyType(type: string): string {
    return workflowElementLabel(type, this.locale.isRtl());
  }
  protected friendlyIssue(
    message: string | null | undefined,
    code?: string | null,
    nodeKey?: string | null,
  ): string {
    return workflowIssueLabel(
      message || '',
      code,
      this.nodes().find((n) => n.nodeKey === nodeKey)?.name,
      this.locale.isRtl(),
    );
  }
  private readonly propertyChoices = signal<Record<string, string>>({});
  private readonly rememberPropertySection = effect(() => {
    if (!this.routingV4()) return;
    const id = this.selectedNodeId();
    const version = this.versionId();
    if (id)
      untracked(() => {
        if (!this.propertyChoices()[version + ':' + id])
          this.openPropertySection(this.nextPropertySection() || 'general');
      });
  });
  protected readonly propertySection = computed(() => {
    const key = this.versionId() + ':' + this.selectedNodeId();
    return this.propertyChoices()[key] || this.nextPropertySection() || 'general';
  });
  protected propertySections(): string[] {
    const type = this.selectedNode()?.type;
    // Typed Step values are authored against the hierarchical tree, the same condition the legacy Values tab has.
    const values = this.hierarchical() ? ['values'] : [];
    if (type === 'UserTask')
      return ['general', 'form', ...values, 'assignment', 'actions', 'advanced'];
    if (type === 'MainActivity')
      return ['general', 'child', ...values, 'assignment', 'actions', 'advanced'];
    if (type === 'Start') return ['general', 'actions', 'advanced'];
    if (type === 'End') return ['general', 'advanced'];
    return ['general', 'event', 'outputs', 'actions', 'advanced'];
  }
  protected nextPropertySection(): string | null {
    const n = this.selectedNode();
    if (!n) return null;
    const c = this.parseConfig(n.configurationJson || '{}');
    if (!n.name.trim()) return 'general';
    if (n.type === 'UserTask' && (!Array.isArray(c['formSteps']) || !c['formSteps'].length))
      return 'form';
    if (n.type === 'MainActivity' && (!c['taskTypeId'] || !c['versionId'])) return 'child';
    if (
      ['UserTask', 'MainActivity'].includes(n.type) &&
      !(Array.isArray(c['assignmentRoleIds']) && c['assignmentRoleIds'].length) &&
      !n.assignmentGroupId
    )
      return 'assignment';
    if (n.type === 'ServiceTask' && !c['connectionId']) return 'event';
    if (n.type !== 'End' && !isRoutingGate(n.type) && !this.outgoingEdgesOf(n.id).length)
      return 'actions';
    return null;
  }
  protected openPropertySection(section: string): void {
    this.propertyChoices.update((v) => ({
      ...v,
      [this.versionId() + ':' + this.selectedNodeId()]: section,
    }));
    if (['general', 'form', 'assignment', 'actions'].includes(section))
      this.inspectorTab.set(section as InspectorTab);
  }
  protected propertyTitle(section: string): string {
    const titles: Record<string, [string, string]> = {
      general: ['Identity', 'التعريف'],
      child: ['Child workflow', 'سير العمل الفرعي'],
      form: ['Form', 'النموذج'],
      assignment: ['Assignment', 'التكليف'],
      values: ['Values', 'القيم'],
      actions: ['Routing', 'التوجيه'],
      advanced: ['Advanced', 'متقدم'],
      event: ['Action and inputs', 'الإجراء والمدخلات'],
      outputs: ['Outputs', 'المخرجات'],
    };
    return (titles[section] || [section, section])[this.locale.isRtl() ? 1 : 0];
  }
  protected propertySummary(section: string): string {
    const n = this.selectedNode();
    if (!n) return '';
    const c = this.parseConfig(n.configurationJson || '{}');
    const t = (en: string, ar: string) => (this.locale.isRtl() ? ar : en);
    if (section === 'general') return n.name;
    if (section === 'form')
      return Array.isArray(c['formSteps']) && c['formSteps'].length
        ? t('Form selected · preview or change', 'تم اختيار النموذج · معاينة أو تغيير')
        : t('Choose the information to collect', 'اختر المعلومات المطلوب جمعها');
    if (section === 'assignment') {
      const count = Array.isArray(c['assignmentRoleIds']) ? c['assignmentRoleIds'].length : 0;
      return count
        ? t(count + ' roles selected', count + ' أدوار محددة')
        : t('Choose who receives this work', 'اختر من يتلقى هذا العمل');
    }
    if (section === 'values')
      return t('Fill form fields from earlier work', 'املأ حقول النموذج من العمل السابق');
    if (section === 'actions')
      return this.outgoingEdgesOf(n.id).length
        ? this.outgoingEdgesOf(n.id)
            .map((e) => this.getNodeName(e.toNodeId))
            .join(' · ')
        : t('Choose where to continue', 'اختر الوجهة التالية');
    if (section === 'advanced')
      return t(
        'Time targets, data and technical settings',
        'المدد المستهدفة والبيانات والإعدادات التقنية',
      );
    if (section === 'child') return t('Build the steps for this Task Type', 'صمم خطوات نوع المهمة');
    if (section === 'outputs')
      return t('Values available to later conditions', 'القيم المتاحة للشروط اللاحقة');
    return t('Configure the automated action', 'اضبط الإجراء الآلي');
  }
  protected elementPurpose(type: string): string {
    const hints: Record<string, [string, string]> = {
      UserTask: ['Collect information using a form.', 'اجمع المعلومات باستخدام نموذج.'],
      MainActivity: ['Organize steps inside a child workflow.', 'نظم الخطوات داخل سير عمل فرعي.'],
      ServiceTask: ['Run an automated action.', 'نفذ إجراءً آلياً.'],
      ExclusiveGateway: ['Choose where to go based on data.', 'اختر الوجهة بناءً على البيانات.'],
      ParallelGateway: ['Start several branches together.', 'ابدأ عدة فروع معاً.'],
      InclusiveGateway: [
        'Start the branches whose conditions match.',
        'ابدأ الفروع التي تطابق شروطها.',
      ],
      JoinGateway: ['Wait for branches before continuing.', 'انتظر الفروع قبل المتابعة.'],
    };
    const hint = hints[type] ?? ['Connect this element to continue.', 'صل العنصر للمتابعة.'];
    return hint[this.locale.isRtl() ? 1 : 0];
  }
  protected setupChecklist(node: CanvasNode): { label: string; done: boolean }[] {
    const config = this.parseConfig(node.configurationJson || '{}');
    const t = (en: string, ar: string) => (this.locale.isRtl() ? ar : en);
    const list: { label: string; done: boolean }[] = [];
    if (node.type === 'UserTask')
      list.push({
        label: t('Choose one form', 'اختر نموذجاً واحداً'),
        done: Array.isArray(config['formSteps']) && config['formSteps'].length === 1,
      });
    if (node.type === 'MainActivity') {
      list.push({
        label: t('Choose the Task Type', 'اختر نوع المهمة'),
        done: !!config['taskTypeId'],
      });
      list.push({
        label: t('Create or open its child workflow', 'أنشئ أو افتح سير العمل الفرعي'),
        done: !!config['versionId'],
      });
    }
    if (['MainActivity', 'UserTask'].includes(node.type))
      list.push({
        label: t('Choose the assigned roles', 'اختر الأدوار المكلفة'),
        done:
          (Array.isArray(config['assignmentRoleIds']) && config['assignmentRoleIds'].length > 0) ||
          !!node.assignmentGroupId,
      });
    if (node.type === 'ServiceTask')
      list.push({
        label: t('Choose the integration connection', 'اختر اتصال التكامل'),
        done: !!config['connectionId'],
      });
    if (node.type !== 'End')
      list.push({
        label: t('Choose where to continue', 'اختر الوجهة التالية'),
        done: this.edges().some((e) => e.fromNodeId === node.id),
      });
    return list;
  }
  protected edgeIssue(edge: CanvasEdge) {
    return this.diagnostics.byConnection().get(edge.transitionKey);
  }
  /** Route order of each connection leaving an ordered Condition; follows every change to the nodes and edges. */
  protected readonly edgeOrder = computed(() => edgeOrders(this.nodes(), this.edges()));
  protected orderOf(edge: CanvasEdge): EdgeOrder | undefined {
    return this.edgeOrder().get(edge.id);
  }
  protected orderLabel(order: EdgeOrder): string {
    return order.otherwise ? (this.locale.isRtl() ? 'وإلا' : 'Else') : String(order.position);
  }
  protected orderDescription(order: EdgeOrder): string {
    if (order.otherwise)
      return this.locale.isRtl() ? 'يُستخدم عندما لا يتطابق أي مسار' : 'Used when no route matches';
    return this.locale.isRtl()
      ? `المسار ${order.position} من ${order.total}`
      : `Route ${order.position} of ${order.total}`;
  }
  /** The badge sits just before the connection's caption so the two never overlap. */
  protected orderBadgeX(edge: CanvasEdge, order: EdgeOrder): number {
    const caption = this.edgeCaption(edge);
    const half = caption ? Math.min(caption.length, 40) * 2.6 + 4 : 0;
    return this.edgeLabelPos(edge).x - half - (order.otherwise ? 20 : 12);
  }
  protected nodeIssues(key: string) {
    return this.diagnostics.byNode().get(key) ?? [];
  }
  protected chooseConnection(conditional: boolean): void {
    const pending = this.pendingConnection();
    if (!pending) return;
    this.pendingConnection.set(null);
    this.connectRoutingNodes(pending.sourceId, pending.targetId, conditional);
  }
  private serverRevision = '';
  protected readonly saveFailure = signal('');
  protected async openRoutingSimulation(): Promise<void> {
    await this.refreshRoutingContext();
    if (this.routingProblem()) return;
    this.bottomTab.set('simulation');
    this.showBottomDrawer.set(true);
    this.drawerHeight.set(420);
  }
  protected focusRoutingNode(key: string): void {
    const node = this.nodes().find((n) => n.nodeKey === key);
    if (node) {
      this.selectNode(node.id);
      this.centerOnNode(node.id);
    }
  }

  /** Where the mapping editor reads and writes: this designer's selected event, addressed through the tree's main root. */
  readonly mappingHost: WorkflowMappingHost = {
    owner: () => {
      const node = this.selectedNode();
      return node && this.definitionId() && this.versionId()
        ? {
            workflowDefinitionId: this.definitionId(),
            workflowVersionId: this.versionId(),
            nodeKey: node.nodeKey,
          }
        : null;
    },
    root: () => (this.definitionId() && this.versionId() ? this.treeRoot() : null),
    readonly: () => this.isReadonly(),
    isChild: () => !!this.editorContext,
    ensureSaved: () => this.ensureSaved(),
  };

  private treeRoot(): { definitionId: string; versionId: string } {
    return (
      this.editorContext?.treeRoot?.() ?? {
        definitionId: this.definitionId(),
        versionId: this.versionId(),
      }
    );
  }

  /** Saves this draft, then every ancestor, so server-side catalogs match what the author sees. */
  private async ensureSaved(): Promise<void> {
    if (!this.isReadonly() && this.saveStatus() !== 'saved')
      await firstValueFrom(this.saveToBackend());
    await this.editorContext?.ensureSaved?.();
  }

  protected async refreshRoutingContext(): Promise<void> {
    try {
      if (this.saveStatus() !== 'saved') await firstValueFrom(this.saveToBackend());
      this.routingContext.set(
        await firstValueFrom(this.routingApi.context(this.definitionId(), this.versionId())),
      );
      this.routingProblem.set('');
    } catch (error) {
      this.routingProblem.set(workflowApiErrorMessage(error, this.translate));
    }
  }
  protected async previewRoutingUpgrade(): Promise<void> {
    this.routingBusy.set(true);
    try {
      await firstValueFrom(this.saveToBackend());
      this.routingPreview.set(
        await firstValueFrom(this.routingApi.preview(this.definitionId(), this.versionId())),
      );
    } catch (error) {
      this.routingProblem.set(workflowApiErrorMessage(error, this.translate));
    } finally {
      this.routingBusy.set(false);
    }
  }
  protected async upgradeRouting(): Promise<void> {
    const preview = this.routingPreview();
    if (!preview?.canUpgrade || this.isReadonly()) return;
    this.routingBusy.set(true);
    try {
      await firstValueFrom(
        this.routingApi.upgrade(this.definitionId(), this.versionId(), preview.revision),
      );
      this.routingPreview.set(null);
      this.loadVersion();
    } catch (error) {
      this.routingProblem.set(workflowApiErrorMessage(error, this.translate));
    } finally {
      this.routingBusy.set(false);
    }
  }
  protected applyRoutingChange(change: RoutingEditorChange): void {
    const node = this.selectedNode();
    if (!node || node.id !== change.nodeId || this.isReadonly()) return;
    let edges = [
      ...this.edges().filter((edge) => edge.fromNodeId !== node.id),
      ...change.edges.filter((edge) => edge.fromNodeId === node.id).map((edge) => ({ ...edge })),
    ];
    const routing = this.parseConfig(change.configuration)['routing'] as RoutingConfiguration;
    const updatedNode = {
      ...node,
      type: change.type,
      configurationJson: change.configuration,
      automaticConditionSourceSuppressed: change.reconnectSource
        ? undefined
        : node.automaticConditionSourceSuppressed,
    };
    const connection =
      this.routingV4() && routing
        ? conditionSourceConnection(updatedNode, this.nodes(), edges, routing)
        : {};
    if (connection.sourceId) {
      const source = this.nodes().find((candidate) => candidate.id === connection.sourceId)!;
      edges = edges.filter((edge) => edge.id !== connection.replaceEdgeId);
      edges.push({
        id: crypto.randomUUID(),
        fromNodeId: source.id,
        toNodeId: node.id,
        transitionKey: `route_${crypto.randomUUID()}`,
        labelEn: '',
        labelAr: '',
        descriptionEn: '',
        outcomeKey: '',
        conditionExpression: '',
        isDefault: false,
        priority: 0,
        automaticConditionSource: { conditionNodeKey: node.nodeKey, sourceNodeKey: source.nodeKey },
      });
    }
    this.pushUndo();
    this.nodes.update((nodes) => nodes.map((n) => (n.id === node.id ? updatedNode : n)));
    this.edges.set(edges);
    this.patchPropsFromNode(this.selectedNode()!);
    this.markUnsaved();
  }
  private selectNode(id: string): void {
    this.onNodeClick(new Event('click'), id);
  }
  protected selectRoutingSource(id: string): void {
    this.selectNode(id);
  }
  protected editRouting(): void {
    const node = this.selectedNode();
    if (!node) return;
    const next = this.edges().find((e) => e.fromNodeId === node.id);
    const gate = next && this.nodes().find((n) => n.id === next.toNodeId && isRoutingGate(n.type));
    if (gate) this.selectNode(gate.id);
    else {
      this.addNode('ExclusiveGateway', node.x + 240, node.y);
      const added = this.selectedNode();
      if (added) this.connectRoutingNodes(node.id, added.id);
    }
    void this.refreshRoutingContext();
  }
  private connectRoutingNodes(sourceId: string, targetId: string, conditional?: boolean): void {
    const source = this.nodes().find((n) => n.id === sourceId);
    if (!source || this.isReadonly()) return;
    const target = this.nodes().find((n) => n.id === targetId);
    if (!target) return;
    const edge = (from: string, to: string) => ({
      id: crypto.randomUUID(),
      fromNodeId: from,
      toNodeId: to,
      transitionKey: `route_${crypto.randomUUID()}`,
      labelEn: '',
      labelAr: '',
      descriptionEn: '',
      outcomeKey: '',
      conditionExpression: '',
      isDefault: false,
      priority: 0,
    });
    if (
      !isRoutingGate(source.type) &&
      source.type !== 'Start' &&
      !['ExclusiveGateway', 'ParallelGateway', 'InclusiveGateway'].includes(target.type)
    ) {
      if (conditional === undefined) {
        this.pendingConnection.set({ sourceId, targetId });
        return;
      }
      if (!conditional) {
        this.edges.update((edges) => [
          ...edges.filter((e) => e.fromNodeId !== sourceId),
          { ...edge(sourceId, targetId), labelEn: 'Always', isDefault: true },
        ]);
        this.markUnsaved();
        return;
      }
    }
    let gate = source;
    if (!isRoutingGate(source.type)) {
      if (
        source.type === 'Start' ||
        ['ExclusiveGateway', 'ParallelGateway', 'InclusiveGateway'].includes(target.type)
      ) {
        this.edges.update((edges) => [
          ...edges.filter((e) => e.fromNodeId !== source.id),
          edge(source.id, target.id),
        ]);
        this.markUnsaved();
        return;
      }
      const existing = this.edges().find((e) => e.fromNodeId === source.id);
      const current =
        existing &&
        this.nodes().find((n) => n.id === existing.toNodeId && n.type === 'ExclusiveGateway');
      if (current) gate = current;
      else {
        this.addNode('ExclusiveGateway', source.x + 240, source.y);
        gate = this.selectedNode()!;
        this.edges.update((edges) => [
          ...edges.filter((e) => e.fromNodeId !== source.id),
          edge(source.id, gate.id),
        ]);
      }
    }
    const data = this.parseConfig(gate.configurationJson || '{}');
    const config = { ...routingDefaults(), ...((data['routing'] as RoutingConfiguration) || {}) };
    const added = edge(gate.id, target.id);
    if (gate.type === 'JoinGateway')
      this.edges.update((edges) =>
        edges.filter(
          (e) => e.fromNodeId !== gate.id || e.transitionKey === config.failureTransitionKey,
        ),
      );
    else if (
      ['ParallelGateway', 'InclusiveGateway'].includes(gate.type) &&
      config.routes.some((r) => !this.edges().some((e) => e.transitionKey === r.transitionKey))
    ) {
      added.transitionKey = config.routes.find(
        (r) => !this.edges().some((e) => e.transitionKey === r.transitionKey),
      )!.transitionKey;
    } else
      config.routes.push({
        transitionKey: added.transitionKey,
        always: gate.type === 'ParallelGateway',
        when: { match: 'All', conditions: [], groups: [] },
      });
    data['routing'] = config;
    this.nodes.update((nodes) =>
      nodes.map((n) => (n.id === gate.id ? { ...n, configurationJson: JSON.stringify(data) } : n)),
    );
    this.edges.update((edges) => [...edges, added]);
    this.selectNode(gate.id);
    this.markUnsaved();
    void this.refreshRoutingContext();
  }
  protected readonly childWindows = signal<ChildEditorWindow[]>([]);
  protected readonly minimizedChildren = computed(() =>
    this.childWindows().filter((child) => child.minimized),
  );
  private readonly childFocusInjector = inject(Injector);
  protected readonly childBusy = signal(false);
  protected readonly childDesigner = WorkflowDesignerComponent;
  protected readonly activeChild = signal<string | null>(null);

  protected openChildEditor(moreInfo = false): void {
    const node = this.selectedNode();
    if (!node || node.type !== 'MainActivity' || this.childBusy()) return;
    const openedFrom = this.authoringStep();
    const parentVersionId = this.versionId();
    const taskTypeId = this.parseConfig(node.configurationJson || '{}')['taskTypeId'] as
      string | undefined;
    const existing = this.childWindows().find((w) => w.nodeId === node.id);
    if (existing) {
      if (existing.taskTypeId === taskTypeId) {
        if (moreInfo && existing.inputs.editorContext) {
          const { definitionId, versionId } = existing.inputs.editorContext;
          this.openTaskTypeMoreInfo(node, definitionId, versionId);
        } else {
          const trigger = this.guided() ? this.guideReturnFocus : undefined;
          this.childWindows.update((windows) =>
            windows.map((w) => (w.nodeId === node.id ? { ...w, trigger, name: node.name } : w)),
          );
          this.restoreChild(node.id);
        }
      } else
        void this.closeChild(node.id).then(() => {
          if (
            this.versionId() === parentVersionId &&
            this.selectedNodeId() === node.id &&
            this.authoringStep() === openedFrom &&
            !this.childWindows().some((w) => w.nodeId === node.id)
          )
            this.openChildEditor(moreInfo);
        });
      return;
    }
    this.childBusy.set(true);
    let parentSaved = false;
    const pendingSave = this.saveStatus() === 'saved' ? of(null) : this.saveToBackend();
    pendingSave
      .pipe(
        switchMap(() => {
          parentSaved = true;
          if (this.versionId() !== parentVersionId) return EMPTY;
          return this.workspaceApi.openChild(
            parentVersionId,
            node.nodeKey,
            this.serverRevision || undefined,
          );
        }),
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.childBusy.set(false)),
      )
      .subscribe({
        next: (child) => {
          if (this.versionId() !== parentVersionId) return;
          this.linkChild(node.id, child, child.versionId, taskTypeId);
          const selected = this.selectedNode();
          if (
            this.authoringStep() !== openedFrom ||
            selected?.id !== node.id ||
            this.parseConfig(selected.configurationJson || '{}')['taskTypeId'] !== taskTypeId
          )
            return;
          if (moreInfo) {
            this.openTaskTypeMoreInfo(selected, child.id, child.versionId);
            return;
          }
          this.childWindows.update((windows) => [
            ...windows,
            {
              nodeId: node.id,
              taskTypeId,
              name: selected.name,
              trigger: this.guided() ? this.guideReturnFocus : undefined,
              minimized: false,
              maximized: false,
              inputs: {
                editorContext: {
                  definitionId: child.id,
                  versionId: child.versionId,
                  parentName: this.definitionName(),
                  classification: this.stepClassification(
                    this.parseConfig(selected.configurationJson || '{}'),
                  ),
                  changed: (versionId) => this.linkChild(node.id, child, versionId, taskTypeId),
                  close: () => void this.closeChild(node.id),
                  treeRoot: () => this.treeRoot(),
                  ensureSaved: () => this.ensureSaved(),
                },
              },
            },
          ]);
          this.activeChild.set(node.id);
        },
        error: (error: unknown) => {
          // The save path already reports its actionable error and retains local edits.
          if (!parentSaved || this.versionId() !== parentVersionId) return;
          this.toast.error(
            workflowApiErrorMessage(error, this.translate, 'workflow.designer.child_open_failed'),
          );
        },
      });
  }

  private linkChild(
    nodeId: string,
    child: WorkspaceWorkflow,
    versionId: string,
    taskTypeId: string | undefined,
  ): void {
    if (this.isReadonly()) return;
    const owner = this.nodes().find((node) => node.id === nodeId);
    if (!owner) return;
    const config = this.parseConfig(owner.configurationJson || '{}');
    if (config['taskTypeId'] !== taskTypeId) return;
    if (
      config['definitionKey'] === child.definitionKey &&
      config['versionId'] === versionId &&
      config['waitForCompletion'] === true
    )
      return;
    this.nodes.update((nodes) =>
      nodes.map((node) =>
        node.id === nodeId
          ? {
              ...node,
              configurationJson: JSON.stringify({
                ...config,
                definitionKey: child.definitionKey,
                versionId,
                waitForCompletion: true,
              }),
            }
          : node,
      ),
    );
    const selected = this.selectedNode();
    if (selected?.id === nodeId) this.patchPropsFromNode(selected);
    this.markUnsaved();
  }

  protected minimizeChild(nodeId: string): void {
    this.childWindows.update((windows) =>
      windows.map((w) => (w.nodeId === nodeId ? { ...w, minimized: true } : w)),
    );
    if (this.activeChild() === nodeId) this.activeChild.set(null);
    // The dock sits behind an open Properties modal, so focus stays in the modal instead.
    if (this.inspectorVisible()) {
      this.focusPropertiesTitle();
      return;
    }
    afterNextRender(
      () => {
        const dockButton = Array.from(
          this.host.nativeElement.querySelectorAll<HTMLButtonElement>(
            '.child-editor-dock [data-child-id]',
          ),
        ).find((button) => button.dataset['childId'] === nodeId);
        dockButton?.focus();
      },
      { injector: this.childFocusInjector },
    );
  }
  protected restoreChild(nodeId: string): void {
    this.childWindows.update((windows) =>
      windows.map((w) => (w.nodeId === nodeId ? { ...w, minimized: false } : w)),
    );
    this.activeChild.set(nodeId);
    afterNextRender(
      () => {
        const dialog = Array.from(
          this.host.nativeElement.querySelectorAll<HTMLElement>('.child-editor-overlay'),
        ).find((overlay) => overlay.style.display !== 'none');
        dialog?.querySelector<HTMLButtonElement>('[cdkFocusInitial]')?.focus();
      },
      { injector: this.childFocusInjector },
    );
  }
  protected maximizeChild(nodeId: string): void {
    this.childWindows.update((windows) =>
      windows.map((w) => (w.nodeId === nodeId ? { ...w, maximized: !w.maximized } : w)),
    );
  }
  protected async closeChild(nodeId: string): Promise<void> {
    const child = this.childWindows().find((w) => w.nodeId === nodeId);
    try {
      if (child?.formContext) {
        // Unsaved form changes offer Save draft, Discard or Keep editing; keeping (or a failed save) leaves it open.
        if (!(await (child.formContext.requestClose?.() ?? true))) return;
      } else if (child?.inputs.editorContext) {
        // A child workflow settles every form editor inside it first (at any depth), then saves itself.
        const context = child.inputs.editorContext;
        if (context.resolveLeave) {
          if (!(await context.resolveLeave())) return;
        } else await context.save?.();
      }
      this.childWindows.update((windows) => windows.filter((w) => w.nodeId !== nodeId));
      if (this.activeChild() === nodeId) this.activeChild.set(null);
      // The modal underneath becomes interactive again only after this render, so focus is returned to it explicitly.
      if (this.inspectorVisible()) this.focusPropertiesTitle();
      else if (this.guided()) {
        if (this.authoringStep() === 'steps') this.loadChildOutlines();
        const trigger = child?.trigger;
        afterNextRender(() => trigger?.isConnected && trigger.focus(), {
          injector: this.childFocusInjector,
        });
      }
    } catch {
      /* Keep the editor open when its save fails. */
    }
  }
  // ── Form editor windows (opened from a Step's form picker) ───────────────────

  private readonly auth = inject(AuthStore);
  /** Creating or changing a form for a Step needs both form and Task Type management; reading either is not enough. */
  protected readonly canAuthorForms = computed(
    () =>
      this.auth.roles().includes(ADMINISTRATOR_ROLE) ||
      (this.auth.hasPermission(PERMISSIONS.manageForms) &&
        this.auth.hasPermission(PERMISSIONS.manageTaskTypes)),
  );
  /** Bumped per Step when its form changed, so only that Step's form list and pinned version are read again. */
  private readonly formRevisions = signal<Record<string, number>>({});
  protected formRevision(nodeId: string): number {
    return this.formRevisions()[nodeId] ?? 0;
  }
  private formEditor?: Type<unknown>;

  protected async openFormEditor(request: {
    mode: 'create' | 'edit' | 'duplicate';
    form?: ActivityForm;
  }): Promise<void> {
    const node = this.selectedNode();
    if (!node || this.isReadonly() || !this.canAuthorForms()) return;
    const config = this.parseConfig(node.configurationJson || '{}');
    const taskTypeId = config['taskTypeId'] as string | undefined;
    if (!taskTypeId || (request.mode !== 'create' && !request.form)) return;
    const key = 'form:' + node.id;
    if (this.childWindows().some((w) => w.nodeId === key)) {
      this.restoreChild(key);
      this.toast.error(
        this.locale.isRtl()
          ? 'محرر النموذج مفتوح بالفعل لهذه الخطوة. أنهِ العمل فيه أو أغلقه أولاً.'
          : 'A form editor is already open for this Step. Finish or close it first.',
      );
      return;
    }
    // A new form replaces the Step's current one, so its rules would be reset: say so before any work is done.
    if (
      request.mode !== 'edit' &&
      replacesFormWithRules(config, '', this.hierarchical()) &&
      !confirm(
        this.locale.isRtl()
          ? 'سيحل النموذج الجديد محل نموذج الخطوة الحالي وتُعاد ضبط قواعده. المتابعة؟'
          : 'The new form will replace this Step’s current form and reset its form rules. Continue?',
      )
    )
      return;
    const { WorkflowEmbeddedFormEditorComponent } =
      await import('../workspace/workflow-embedded-form-editor.component');
    this.formEditor = WorkflowEmbeddedFormEditorComponent;
    const context: FormEditorContext = {
      mode: request.mode,
      taskTypeId,
      stepName: node.name,
      form: request.form,
      classification: this.stepClassification(config),
      use: (pinned) => this.useFormInStep(node.id, pinned),
      close: () => void this.closeChild(key),
    };
    this.childWindows.update((windows) => [
      ...windows,
      {
        nodeId: key,
        taskTypeId,
        name: node.name,
        minimized: false,
        maximized: false,
        component: this.formEditor,
        formContext: context,
        inputs: { context },
      },
    ]);
    this.activeChild.set(key);
  }

  /**
   * What classifies a workflow of this designer: its own Activity Type, or — for a child workflow, which cannot
   * hold one — the classification of the Task Type Step it was opened from.
   */
  private inheritedClassification(): ActivityClassification | undefined {
    const own = {
      departmentCode: this.workspace()?.departmentCode,
      fieldActivityCode: this.workspace()?.fieldActivityCode,
    };
    return isClassified(own) ? own : this.editorContext?.classification;
  }
  /** A Step's own Department and Field Activity Type when it has both, else the one it inherits. */
  private stepClassification(config: Record<string, unknown>): ActivityClassification | undefined {
    const own = {
      departmentCode: config['departmentCode'] as string | undefined,
      fieldActivityCode: config['fieldActivityCode'] as string | undefined,
    };
    return isClassified(own) ? own : this.inheritedClassification();
  }

  /**
   * Whether any form editor in this designer, including those inside child workflow windows, has unsaved changes
   * or is still publishing/attaching (leaving then would destroy the result and its feedback).
   */
  protected hasDirtyForms(): boolean {
    return this.childWindows().some((child) =>
      child.formContext
        ? !!child.formContext.isDirty?.() || !!child.formContext.isBusy?.()
        : !!child.inputs.editorContext?.hasDirtyForms?.(),
    );
  }

  /**
   * Settles every unsaved editor in this designer before it is closed or left. Each dirty form window — open or
   * minimized, at any depth — is brought forward and offers Save draft, Discard or Keep editing; then the workflow
   * itself is saved. Resolves false (and nothing is left) when a choice is Keep editing or a save fails.
   */
  protected async resolveLeave(): Promise<boolean> {
    for (const child of this.childWindows()) {
      if (child.formContext) {
        // Every form's own guard decides, clean or not: a busy window (publishing, attaching) refuses to be left so
        // its result, pin and failure feedback are not destroyed behind a minimized window.
        const needsAnswer = !!child.formContext.isDirty?.() || !!child.formContext.isBusy?.();
        const wasMinimized = child.minimized;
        if (needsAnswer) this.bringForward(child.nodeId);
        const leave = await (child.formContext.requestClose?.() ?? true);
        if (!leave) return false;
        if (wasMinimized && needsAnswer) this.setMinimized(child.nodeId);
      } else if (child.inputs.editorContext?.resolveLeave) {
        const wasMinimized = child.minimized;
        const dirty = !!child.inputs.editorContext.hasDirtyForms?.();
        if (dirty) this.bringForward(child.nodeId);
        if (!(await child.inputs.editorContext.resolveLeave())) return false;
        if (wasMinimized && dirty) this.setMinimized(child.nodeId);
      } else if (child.inputs.editorContext?.save) {
        try {
          await child.inputs.editorContext.save();
        } catch {
          return false;
        }
      }
    }
    try {
      await firstValueFrom(this.saveToBackend());
      return true;
    } catch {
      return false;
    }
  }
  /** Shows a window (for a question it has to ask) without moving focus to its title bar. */
  private bringForward(nodeId: string): void {
    this.childWindows.update((windows) =>
      windows.map((w) => (w.nodeId === nodeId ? { ...w, minimized: false } : w)),
    );
    this.activeChild.set(nodeId);
  }
  private setMinimized(nodeId: string): void {
    this.childWindows.update((windows) =>
      windows.map((w) => (w.nodeId === nodeId ? { ...w, minimized: true } : w)),
    );
    if (this.activeChild() === nodeId) this.activeChild.set(null);
  }

  /** Pins the published version in the Step the window was opened from — no other Step, and no running instance, is touched. */
  private useFormInStep(nodeId: string, pinned: PinnedForm): void {
    const owner = this.nodes().find((node) => node.id === nodeId);
    if (!owner || this.isReadonly()) return;
    const config = pinFormToStep(
      this.parseConfig(owner.configurationJson || '{}'),
      pinned,
      this.hierarchical(),
    );
    this.nodes.update((nodes) =>
      nodes.map((node) =>
        node.id === nodeId ? { ...node, configurationJson: JSON.stringify(config) } : node,
      ),
    );
    // The Step the window was opened from is the one that changed: show it, even if another was selected meanwhile.
    if (this.selectedNodeId() !== nodeId) {
      this.selectedNodeId.set(nodeId);
      this.selectedNodeIds.set([nodeId]);
      this.selectedEdgeId.set(null);
    }
    const origin = this.nodes().find((node) => node.id === nodeId);
    if (origin) this.patchPropsFromNode(origin);
    this.formRevisions.update((revisions) => ({
      ...revisions,
      [nodeId]: (revisions[nodeId] ?? 0) + 1,
    }));
    this.markUnsaved();
  }

  protected windowNoun(child: ChildEditorWindow, title = false): string {
    const form = !!child.formContext;
    if (this.locale.isRtl()) return form ? 'محرر النموذج' : 'سير العمل الفرعي';
    return form ? (title ? 'Form' : 'form editor') : title ? 'Child workflow' : 'child workflow';
  }
  protected dockLabel(): string {
    const onlyWorkflows = this.minimizedChildren().every((child) => !child.formContext);
    if (this.locale.isRtl()) return onlyWorkflows ? 'مسارات العمل المصغرة' : 'المحررات المصغرة';
    return onlyWorkflows ? 'Minimized child workflows' : 'Minimized editors';
  }

  @ViewChild('canvasSvg') canvasSvgRef!: ElementRef<SVGSVGElement>;
  @ViewChild('canvasScroll') canvasScrollRef?: ElementRef<HTMLDivElement>;

  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly versionsService = inject(WorkflowVersionsService);
  private readonly definitionsService = inject(WorkflowDefinitionsService);
  private readonly catalogService = inject(WorkflowActionsCatalogService);
  private readonly bindingsService = inject(WorkflowBindingsService);
  private readonly slaPoliciesService = inject(WorkflowSlaPoliciesService);
  private readonly toast = inject(ToastService);
  private readonly translate = inject(TranslateService);
  private readonly fb = inject(FormBuilder);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly theme = inject(ThemeService);
  protected readonly locale = inject(LocaleService);

  // ── Route params
  protected readonly definitionId = signal('');
  protected readonly versionId = signal('');

  // ── Version state
  protected readonly version = signal<WorkflowVersionDetailDto | null>(null);
  protected readonly definitionName = signal('');
  protected readonly isLoading = signal(true);
  protected readonly loadError = signal<string | null>(null);
  protected readonly isReadonly = computed(() => this.version()?.status !== 'Draft');

  // ── Lifecycle actions
  protected readonly publishing = signal(false);
  protected readonly cloning = signal(false);
  protected readonly retiring = signal(false);

  // ── Save state
  protected readonly saveStatus = signal<'saved' | 'unsaved' | 'saving' | 'error'>('saved');
  private readonly autosave$ = new Subject<void>();
  private editRevision = 0;
  private activeSave: Promise<WorkflowVersionDto | null> | null = null;
  private savingVersion = '';

  // ── Canvas state
  protected readonly workspace = signal<WorkspaceSettings | undefined>(undefined);
  protected readonly taskTypeMoreInfoEditor = signal<{
    nodeKey: string;
    name: string;
    definitionId: string;
    versionId: string;
  } | null>(null);
  protected readonly taskTypeMoreInfoOwner = () => this.taskTypeMoreInfoEditor()!;
  protected readonly taskTypeMoreInfoRoot = () => ({
    definitionId: this.definitionId(),
    versionId: this.versionId(),
  });
  protected updateTaskTypeMoreInfo(nodeKey: string, layout: MoreInfoLayout) {
    const settings = this.workspace();
    if (settings?.kind === 'Main')
      this.updateWorkspace({
        ...settings,
        taskTypeMoreInfo: { ...settings.taskTypeMoreInfo, [nodeKey]: layout },
      });
  }
  private openTaskTypeMoreInfo(node: CanvasNode, definitionId: string, versionId: string): void {
    this.closeProperties();
    if (this.guided()) {
      this.authoringStep.set('more-info');
      this.lastGuidedStep.set('more-info');
    }
    this.taskTypeMoreInfoEditor.set({
      nodeKey: node.nodeKey,
      name: node.name,
      definitionId,
      versionId,
    });
    this.focusGuideHeading('#task-type-more-info-title');
  }
  protected closeTaskTypeMoreInfo(): void {
    this.taskTypeMoreInfoEditor.set(null);
    if (this.guided()) this.focusGuideHeading();
  }
  protected async finishTaskTypeMoreInfo() {
    const editor = this.taskTypeMoreInfoEditor();
    try {
      await this.ensureSaved();
      if (this.taskTypeMoreInfoEditor() === editor) this.closeTaskTypeMoreInfo();
    } catch {
      // The draft save reports the API error and keeps the editor open.
    }
  }
  private removeDeletedTaskTypeLayouts(keys: string[]) {
    const settings = this.workspace();
    if (!settings?.taskTypeMoreInfo) return;
    const remaining = Object.entries(settings.taskTypeMoreInfo).filter(
      ([key]) => !keys.includes(key),
    );
    this.workspace.set({ ...settings, taskTypeMoreInfo: Object.fromEntries(remaining) });
    const open = this.taskTypeMoreInfoEditor();
    if (open && keys.includes(open.nodeKey)) this.taskTypeMoreInfoEditor.set(null);
  }
  protected readonly moreInfoOpen = signal(false);
  protected readonly moreInfoRoot = () => {
    const savedRoot = this.workspace()?.moreInfo?.treeRoot;
    return !this.editorContext?.treeRoot && savedRoot
      ? { definitionId: savedRoot.workflowDefinitionId, versionId: savedRoot.workflowVersionId }
      : this.treeRoot();
  };
  protected readonly moreInfoOwner = () => ({
    definitionId: this.definitionId(),
    versionId: this.versionId(),
  });
  protected readonly saveMoreInfoDraft = () => this.ensureSaved();
  protected updateMoreInfo(moreInfo: MoreInfoLayout) {
    const settings = this.workspace();
    if (settings?.kind === 'Child') this.updateWorkspace({ ...settings, moreInfo });
  }
  protected readonly settingsOpen = signal(false);
  /** An organization scope entry that was started in setup but not yet added or cancelled. */
  protected readonly scopePending = signal(false);
  protected readonly authoringSteps = ['setup', 'tasks', 'steps', 'more-info', 'review'] as const;
  protected readonly authoringStep = signal<'graph' | (typeof this.authoringSteps)[number]>(
    'graph',
  );
  protected readonly lastGuidedStep = signal<(typeof this.authoringSteps)[number]>('setup');
  protected readonly canGuide = computed(
    () => this.hierarchical() && this.workspace()?.kind === 'Main' && !this.editorContext,
  );
  protected readonly guided = computed(() => this.canGuide() && this.authoringStep() !== 'graph');
  private readonly linearAuthoringPath = computed(() => {
    const nodes = this.nodes();
    if (nodes.some((node) => !['Start', 'MainActivity', 'End'].includes(node.type))) return null;
    const starts = nodes.filter((node) => node.type === 'Start');
    const ends = nodes.filter((node) => node.type === 'End');
    if (starts.length !== 1 || ends.length !== 1) return null;
    const edges = this.edges();
    if (
      edges.some(
        (edge) => edge.conditionExpression || edge.outcomeKey || edge.automaticConditionSource,
      )
    )
      return null;
    const bySource = new Map(edges.map((edge) => [edge.fromNodeId, edge]));
    const end = ends[0].id;
    if (bySource.size !== edges.length || bySource.has(end)) return null;
    const known = new Set(nodes.map((node) => node.id));
    const ordered = [starts[0].id];
    const visited = new Set(ordered);
    for (let edge = bySource.get(ordered[0]); edge; edge = bySource.get(edge.toNodeId)) {
      if (visited.has(edge.toNodeId) || !known.has(edge.toNodeId)) return null;
      ordered.push(edge.toNodeId);
      visited.add(edge.toNodeId);
    }
    if (ordered.length - 1 !== edges.length) return null;
    return [
      ...ordered.filter((id) => id !== end),
      ...nodes
        .filter((node) => node.type === 'MainActivity' && !visited.has(node.id))
        .map((node) => node.id),
      end,
    ];
  });
  protected readonly taskTypesInDraft = computed(() => {
    const nodes = this.nodes().filter((node) => node.type === 'MainActivity');
    const order = this.linearAuthoringPath();
    if (!order) return nodes;
    return [...nodes].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  });
  protected readonly canConnectStages = computed(() => {
    const path = this.linearAuthoringPath();
    return !this.isReadonly() && !!path && path.length > 2 && this.edges().length < path.length - 1;
  });

  protected connectAuthoringStages(): void {
    const path = this.linearAuthoringPath();
    if (!path || !this.canConnectStages()) return;
    const current = new Map(this.edges().map((edge) => [edge.fromNodeId, edge]));
    this.pushUndo();
    this.edges.set(
      path.slice(1).map((to, index) => {
        const from = path[index];
        const edge = current.get(from);
        return edge
          ? { ...edge, toNodeId: to }
          : {
              id: crypto.randomUUID(),
              fromNodeId: from,
              toNodeId: to,
              transitionKey: `route_${crypto.randomUUID()}`,
              labelEn: index ? 'Always' : '',
              labelAr: '',
              descriptionEn: '',
              outcomeKey: '',
              conditionExpression: '',
              isDefault: true,
              priority: 0,
            };
      }),
    );
    this.markUnsaved();
    if (this.routingV4()) void this.refreshRoutingContext();
  }
  protected readonly setupReady = computed(() => {
    const settings = this.workspace();
    return (
      !!settings &&
      hasRequiredClassification(settings) &&
      hasRequiredLocation(settings) &&
      !this.scopePending()
    );
  });
  protected readonly activityLocked = signal(false);
  protected readonly outlines = signal<Record<string, ChildOutline>>({});
  protected readonly outlineState = signal<'loading' | 'ready' | 'error'>('loading');
  private outlineRequest = 0;
  private readonly guideTypes = signal<ReferenceItem[]>([]);
  protected taskTypeLabel(node: CanvasNode) {
    const id = this.parseConfig(node.configurationJson || '{}')['taskTypeId'];
    const item = this.guideTypes().find((type) => type.id === id);
    return item ? this.guideText(item.nameEn, item.nameAr || item.nameEn) : '';
  }
  protected outlineFor(node: CanvasNode) {
    const child = this.outlines()[node.nodeKey];
    return child?.taskTypeId === this.parseConfig(node.configurationJson || '{}')['taskTypeId']
      ? child
      : undefined;
  }
  protected nextStepNames(outline: ChildOutline, keys: string[]): string {
    return keys
      .map((key) => {
        const node = outline.nodes.find((item) => item.key === key);
        return node ? this.guideText(node.name, node.nameAr || node.name) : key;
      })
      .join(this.guideText(', ', '، '));
  }
  protected loadChildOutlines(): void {
    const version = this.versionId();
    const request = ++this.outlineRequest;
    this.outlineState.set('loading');
    this.workspaceApi
      .childOutlines(version)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (outlines) => {
          if (this.versionId() !== version || request !== this.outlineRequest) return;
          this.outlines.set(outlines);
          this.outlineState.set('ready');
        },
        error: () => {
          if (this.versionId() === version && request === this.outlineRequest)
            this.outlineState.set('error');
        },
      });
  }
  private guideReturnFocus?: HTMLElement;

  protected guideText(en: string, ar: string): string {
    return this.locale.isRtl() ? ar : en;
  }

  protected authoringLabel(step: (typeof this.authoringSteps)[number]): string {
    const labels = {
      setup: this.guideText('Workflow setup', 'إعداد سير العمل'),
      tasks: this.guideText('Task Types', 'أنواع المهام'),
      steps: this.guideText('Steps and events', 'الخطوات والأحداث'),
      'more-info': this.guideText('More Info', 'معلومات إضافية'),
      review: this.guideText('Review & publish', 'المراجعة والنشر'),
    };
    return labels[step];
  }

  protected goToAuthoring(step: 'graph' | (typeof this.authoringSteps)[number]): void {
    if (step === 'setup') this.settingsOpen.set(true);
    if (step === 'steps') this.loadChildOutlines();
    if ((step === 'tasks' || step === 'steps') && !this.guideTypes().length)
      this.workspaceApi
        .references('task-types')
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: (types) => this.guideTypes.set(types),
          error: () => undefined,
        });
    if (step !== 'more-info') this.taskTypeMoreInfoEditor.set(null);
    this.authoringStep.set(step);
    if (step === 'graph') this.switchTab('designer');
    else {
      this.lastGuidedStep.set(step);
      this.focusGuideHeading();
    }
  }

  protected authoringStatus(step: (typeof this.authoringSteps)[number]): string {
    switch (step) {
      case 'setup':
        return this.setupReady()
          ? this.guideText('Set up', 'تم الإعداد')
          : this.guideText('Needs setup', 'يحتاج إعدادًا');
      case 'tasks':
        return this.guideText(
          `${this.taskTypesInDraft().length} task types`,
          `${this.taskTypesInDraft().length} أنواع مهام`,
        );
      case 'steps':
        return this.guideText('Child workflows', 'مسارات العمل الفرعية');
      case 'more-info':
        return this.taskTypesInDraft().some((node) => this.moreInfoIncomplete(node))
          ? this.guideText('Needs setup', 'يحتاج إعدادًا')
          : this.taskTypesInDraft().some((node) => this.taskConfigurationCount(node) > 0)
            ? this.guideText('Sections added', 'تمت إضافة أقسام')
            : this.guideText('Optional', 'اختياري');
      case 'review': {
        const result = this.validationResult();
        if (this.isReadonly()) return '';
        if (this.validating() || this.checkState() === 'checking')
          return this.guideText('Checking…', 'جارٍ التحقق…');
        if (!result) return this.guideText('Check required', 'يلزم التحقق');
        return result.isValid
          ? this.guideText('Ready', 'جاهز')
          : this.guideText(
              `${result.errors?.length ?? 0} issues`,
              `${result.errors?.length ?? 0} مشكلات`,
            );
      }
    }
  }

  protected guideTask(
    node: CanvasNode,
    action: 'properties' | 'steps' | 'more-info',
    event?: Event,
  ): void {
    this.guideReturnFocus =
      event?.currentTarget instanceof HTMLElement ? event.currentTarget : undefined;
    this.selectedNodeId.set(node.id);
    this.selectedNodeIds.set([node.id]);
    this.selectedEdgeId.set(null);
    this.patchPropsFromNode(node);
    if (action === 'properties') {
      this.inspectorTab.set('general');
      this.openProperties();
    } else this.openChildEditor(action === 'more-info');
  }

  protected hasSelectedTaskType(node: CanvasNode): boolean {
    return !!this.parseConfig(node.configurationJson || '{}')['taskTypeId'];
  }

  protected taskConfigurationCount(node: CanvasNode): number {
    return this.workspace()?.taskTypeMoreInfo?.[node.nodeKey]?.sections.length ?? 0;
  }

  protected moreInfoIncomplete(node: CanvasNode): boolean {
    return !!this.workspace()?.taskTypeMoreInfo?.[node.nodeKey]?.sections.some(
      (section) =>
        !section.labelEn.trim() ||
        !section.labelAr.trim() ||
        !section.fields.length ||
        section.fields.some((field) => !field.labelEn.trim() && !field.labelAr.trim()),
    );
  }

  protected isSetupIssue(code?: string | null): boolean {
    return (
      !!code &&
      (code.includes('SCOPE') || code.includes('LOCATION') || code === 'WORKSPACE_ACTIVITY')
    );
  }

  protected checkAuthoring(): void {
    if (this.blockedByScopeEntry()) return;
    if (this.routingV4()) this.retryDesignCheck();
    else this.validate();
  }

  private focusGuideHeading(selector = '[data-authoring-title]'): void {
    afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus(), {
      injector: this.childFocusInjector,
    });
  }
  /** Explicit Save, Validate and Publish refuse while a scope entry is unfinished; autosave only ever sees completed entries. */
  private blockedByScopeEntry(): boolean {
    if (!this.scopePending() || this.isReadonly()) return false;
    if (this.guided()) this.goToAuthoring('setup');
    this.settingsOpen.set(true);
    this.toast.error(
      this.locale.isRtl()
        ? 'أضف إدخال النطاق التنظيمي الجاري أو ألغه أولاً.'
        : 'Add or cancel the organization scope entry in progress first.',
    );
    return true;
  }
  protected readonly workCount = computed(
    () =>
      this.nodes().filter(
        (node) => node.type === (this.workspace()?.kind === 'Child' ? 'UserTask' : 'MainActivity'),
      ).length,
  );
  protected async navigateContext(parent = false): Promise<void> {
    if (parent && this.editorContext) {
      // The window host settles this child — and every form editor inside it — before it closes.
      this.editorContext.close();
      return;
    }
    const id = parent ? this.workspace()?.parentDefinitionId : undefined;
    await this.leaveTo(
      id ? ['/admin/workflow/definitions', id, 'versions'] : ['/admin/workflow/definitions'],
    );
  }
  /** Set while a toolbar action that already settled every editor navigates, so the route guard does not ask again. */
  private leaveSettled = false;
  /** Whether the route may be left: every unsaved form editor offers Save draft, Discard or Keep editing first. */
  async canLeaveRoute(): Promise<boolean> {
    if (this.leaveSettled || this.editorContext) return true;
    return this.resolveLeave();
  }
  private async leaveTo(commands: unknown[]): Promise<void> {
    if (!(await this.resolveLeave())) return;
    this.leaveSettled = true;
    try {
      await this.router.navigate(commands);
    } finally {
      this.leaveSettled = false;
    }
  }
  protected updateWorkspace(settings: WorkspaceSettings): void {
    if (!this.isReadonly()) {
      this.workspace.set(settings);
      this.markUnsaved();
    }
  }
  protected readonly nodes = signal<CanvasNode[]>([]);
  protected readonly edges = signal<CanvasEdge[]>([]);
  protected readonly variables = signal<CanvasVariable[]>([]);
  protected readonly canvasWorld = computed(() =>
    canvasWorldSize(
      this.nodes().map((n) => ({ ...n, width: this.nodeWidth(n), height: this.nodeHeight(n) })),
    ),
  );

  // ── Selection
  protected readonly selectedNodeId = signal<string | null>(null);
  protected readonly selectedEdgeId = signal<string | null>(null);
  protected readonly selectedNode = computed(
    () => this.nodes().find((n) => n.id === this.selectedNodeId()) ?? null,
  );
  protected readonly selectedEdge = computed(
    () => this.edges().find((e) => e.id === this.selectedEdgeId()) ?? null,
  );

  // ── Inspector state
  protected readonly inspectorTab = signal<InspectorTab>('general');

  // ── Bottom drawer
  protected readonly bottomTab = signal<BottomTab>('validation');
  protected readonly showBottomDrawer = signal(false);

  // ── Drag state (not signal — updated at 60fps)
  private dragging: {
    nodeId: string;
    startX: number;
    startY: number;
    origPositions: Record<string, { x: number; y: number }>;
  } | null = null;

  // ── Connection drawing
  protected readonly drawingEdge = signal<{
    fromNodeId: string;
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    outcomeKey?: string;
  } | null>(null);
  /** Node under cursor while dragging a connection (drop target highlight). */
  protected readonly connectHoverNodeId = signal<string | null>(null);

  // ── Pan/Zoom
  protected readonly panX = signal(0);
  protected readonly panY = signal(0);
  protected readonly zoom = signal(1);
  private panning: { startX: number; startY: number; origPanX: number; origPanY: number } | null =
    null;

  // ── Node properties form
  protected readonly propsForm = this.fb.group({
    name: ['', Validators.required],
    nameAr: [''],
    description: [''],
    descriptionAr: [''],
    instructionsEn: [''],
    instructionsAr: [''],
    nodePriority: [0],
    actionKey: [''],
    assignmentKey: [''],
    assignmentGroupId: [''],
    assignmentPurpose: [''],
    fallbackAssignmentKey: [''],
    requiresClaim: [false],
    allowSelfClaim: [false],
    configJson: [''],
    timerType: ['Duration' as TimerTypeOption],
    dueAt: [''],
    duration: [''],
    signalKey: [''],
    templateKey: [''],
    failurePolicy: ['Continue' as NotificationFailurePolicyOption],
    slaPolicyId: [''],
    slaDurationHours: [0],
    slaEscalationKey: [''],
    inputMappingJson: [''],
    outputMappingJson: [''],
    formKey: [''],
    formSchemaJson: [''],
    setVariablesJson: [''],
    eventKey: [''],
    correlationVariable: [''],
    definitionKey: [''],
    waitForCompletion: [true],
    callVersionId: [''],
    callInputMappingsJson: ['{}'],
    callOutputMappingsJson: ['{}'],
  });

  protected readonly formFieldTypes: FormFieldType[] = [
    'text',
    'textarea',
    'number',
    'date',
    'select',
  ];
  protected readonly formFields = signal<FormFieldRow[]>([]);

  // ── Transition (edge) form
  protected readonly edgeForm = this.fb.group({
    transitionKey: [''],
    labelEn: [''],
    labelAr: [''],
    descriptionEn: [''],
    outcomeKey: [''],
    conditionExpression: [''],
    isDefault: [false],
    priority: [0],
  });

  // ── Enums / options
  protected readonly timerTypeOptions: TimerTypeOption[] = ['DueDate', 'Duration'];
  protected readonly notifFailurePolicyOptions: NotificationFailurePolicyOption[] = [
    'Continue',
    'Retry',
    'FailWorkflow',
  ];
  protected readonly executionTriggerOptions = ['OnEnter', 'OnComplete', 'OnOutcome', 'OnFailure'];
  protected readonly actionFailurePolicyOptions = [
    'Continue',
    'Retry',
    'FailActivity',
    'FailWorkflow',
    'CreateIncident',
  ];
  protected readonly variableTypes: CanvasVariable['dataType'][] = [
    'String',
    'Integer',
    'Decimal',
    'Boolean',
    'Date',
    'DateTime',
    'Guid',
    'Json',
  ];

  // ── Inspector tab definitions
  // Both business activity types configure ordered versioned forms from their own Task Type.
  private static readonly ACTIVITY_TABS: { id: InspectorTab; labelKey: string; helpKey: string }[] =
    [
      {
        id: 'general',
        labelKey: 'workflow.designer.tab_general',
        helpKey: 'workflow.designer.tab_help_general',
      },
      {
        id: 'assignment',
        labelKey: 'workflow.designer.tab_assignment',
        helpKey: 'workflow.designer.tab_help_assignment',
      },
      {
        id: 'form',
        labelKey: 'workflow.designer.tab_form',
        helpKey: 'workflow.designer.tab_help_form',
      },
      {
        id: 'actions',
        labelKey: 'workflow.designer.tab_actions',
        helpKey: 'workflow.designer.tab_help_actions',
      },
      {
        id: 'sla',
        labelKey: 'workflow.designer.tab_sla',
        helpKey: 'workflow.designer.tab_help_sla',
      },
      {
        id: 'values',
        labelKey: 'workflow.designer.tab_values',
        helpKey: 'workflow.designer.tab_help_values',
      },
    ];
  /** The tabs an activity of this type shows; empty for nodes that have a single settings panel. */
  static tabsFor(
    type: NodeType | undefined | null,
  ): { id: InspectorTab; labelKey: string; helpKey: string }[] {
    if (type === 'UserTask') return WorkflowDesignerComponent.ACTIVITY_TABS;
    if (type === 'MainActivity') return WorkflowDesignerComponent.ACTIVITY_TABS;
    return [];
  }
  protected readonly userTaskTabs = computed(() =>
    WorkflowDesignerComponent.tabsFor(this.selectedNode()?.type).filter(
      (t) =>
        !(this.hierarchical() && this.selectedNode()?.type === 'MainActivity' && t.id === 'form') &&
        // Typed step values need the hierarchical tree the mapping catalog is built from.
        !(t.id === 'values' && !this.hierarchical()),
    ),
  );
  /** Non-business nodes fall back to General. */
  protected readonly activeInspectorTab = computed<InspectorTab>(() =>
    this.userTaskTabs().some((t) => t.id === this.inspectorTab()) ? this.inspectorTab() : 'general',
  );
  protected readonly activeTabHelpKey = computed(
    () =>
      this.userTaskTabs().find((t) => t.id === this.activeInspectorTab())?.helpKey ??
      'workflow.designer.tab_help_general',
  );

  // ── Palette
  protected readonly paletteNodes: {
    type: NodeType;
    protocol?: string;
    labelKey: string;
    label: string;
    category: string;
    descKey: string;
  }[] = [
    {
      type: 'Start',
      labelKey: 'workflow.designer.node_start',
      label: 'Start',
      category: 'flow',
      descKey: 'workflow.designer.node_desc_start',
    },
    {
      type: 'End',
      labelKey: 'workflow.designer.node_end',
      label: 'End',
      category: 'flow',
      descKey: 'workflow.designer.node_desc_end',
    },
    {
      type: 'ExclusiveGateway',
      labelKey: 'workflow.designer.node_exclusive_gateway',
      label: 'Decision',
      category: 'flow',
      descKey: 'workflow.designer.node_desc_exclusive_gateway',
    },
    {
      type: 'InclusiveGateway',
      labelKey: 'workflow.designer.node_inclusive_gateway',
      label: 'Inclusive Gateway',
      category: 'flow',
      descKey: 'workflow.designer.node_desc_inclusive_gateway',
    },
    {
      type: 'ParallelGateway',
      labelKey: 'workflow.designer.node_parallel_gateway',
      label: 'Parallel Fork',
      category: 'flow',
      descKey: 'workflow.designer.node_desc_parallel_gateway',
    },
    {
      type: 'JoinGateway',
      labelKey: 'workflow.designer.node_join_gateway',
      label: 'Join',
      category: 'flow',
      descKey: 'workflow.designer.node_desc_join_gateway',
    },
    {
      type: 'MainActivity',
      labelKey: 'workflow.designer.node_main_activity',
      label: 'Main Activity',
      category: 'tasks',
      descKey: 'workflow.designer.node_desc_main_activity',
    },
    {
      type: 'UserTask',
      labelKey: 'workflow.designer.node_user_task',
      label: 'User Task',
      category: 'tasks',
      descKey: 'workflow.designer.node_desc_user_task',
    },
    {
      type: 'ServiceTask',
      protocol: 'Sms',
      labelKey: 'workflow.designer.node_sms',
      label: 'SMS',
      category: 'events',
      descKey: 'workflow.designer.node_desc_sms',
    },
    {
      type: 'ServiceTask',
      labelKey: 'workflow.designer.node_service_task',
      label: 'API Request',
      category: 'automation',
      descKey: 'workflow.designer.node_desc_service_task',
    },
    {
      type: 'NotificationTask',
      labelKey: 'workflow.designer.node_notification_task',
      label: 'Email',
      category: 'automation',
      descKey: 'workflow.designer.node_desc_notification_task',
    },
    {
      type: 'Timer',
      labelKey: 'workflow.designer.node_timer',
      label: 'Timer',
      category: 'events',
      descKey: 'workflow.designer.node_desc_timer',
    },
    {
      type: 'WaitEvent',
      labelKey: 'workflow.designer.node_wait_event',
      label: 'Wait for Event',
      category: 'events',
      descKey: 'workflow.designer.node_desc_wait_event',
    },
  ];

  protected readonly paletteCategories = [
    { id: 'flow', labelKey: 'workflow.designer.palette_cat_flow' },
    { id: 'tasks', labelKey: 'workflow.designer.palette_cat_tasks' },
    { id: 'automation', labelKey: 'workflow.designer.palette_cat_automation' },
    { id: 'events', labelKey: 'workflow.designer.palette_cat_events' },
  ];

  protected readonly paletteSearch = signal('');
  protected readonly filteredPalette = computed(() => {
    const q = this.paletteSearch().toLowerCase().trim();
    if (!q) return this.paletteNodes;
    return this.paletteNodes.filter(
      (p) => p.label.toLowerCase().includes(q) || p.type.toLowerCase().includes(q),
    );
  });
  protected readonly filteredPaletteByCategory = computed(() => {
    const nodes = this.filteredPalette();
    return this.paletteCategories
      .map((cat) => ({
        ...cat,
        nodes: nodes.filter((n) => n.category === cat.id),
      }))
      .filter((c) => c.nodes.length > 0);
  });

  // ── Validation
  protected readonly validationResult = this.diagnostics.result;
  protected readonly validating = signal(false);

  // ── Active main tab (designer | xml)
  protected readonly activeTab = signal<'designer' | 'xml'>('designer');
  protected readonly xmlContent = signal('');
  protected readonly xmlWrap = signal(true);
  protected readonly xmlCopied = signal(false);
  protected readonly xmlLines = computed(() => highlightXml(this.xmlContent()));
  protected readonly xmlStats = computed(() => ({
    activities: this.nodes().length,
    transitions: this.edges().length,
    variables: this.variables().length,
  }));
  protected readonly connectGuideDismissed = signal(false);
  protected readonly showConnectGuide = computed(
    () =>
      !this.hierarchical() &&
      !this.isReadonly() &&
      this.activeTab() === 'designer' &&
      this.nodes().length >= 2 &&
      this.edges().length === 0 &&
      !this.connectGuideDismissed() &&
      !this.drawingEdge() &&
      !this.showOnboarding() &&
      !this.showTour(),
  );

  // ── Delete confirmation
  private readonly deleteIds = signal<string[]>([]);
  protected readonly deleteImpact = computed(() => {
    const ids = new Set(this.deleteIds());
    const nodes = this.nodes().filter((n) => ids.has(n.id));
    const edges = this.edges().filter((e) => ids.has(e.fromNodeId) || ids.has(e.toNodeId));
    const layouts = nodes.flatMap(
      (n) => this.workspace()?.taskTypeMoreInfo?.[n.nodeKey]?.sections ?? [],
    );
    return {
      nodes,
      edges,
      sections: layouts.length,
      fields: layouts.reduce((count, s) => count + s.fields.length, 0),
      taskTypes: nodes.filter((n) => n.type === 'MainActivity').length,
      editorOpen: this.childWindows().some((w) => ids.has(w.nodeId)),
    };
  });
  protected readonly deleteTarget = signal<CanvasNode | null>(null);

  // ── Action catalog
  protected readonly actionCatalog = signal<WorkflowActionCatalogEntryDto[]>([]);
  protected readonly catalogLoading = signal(false);

  protected readonly assignmentGroups = signal<WorkflowAssignmentGroupDto[]>([]);
  protected readonly assignmentGroupsLoading = signal(false);
  protected readonly organizationId = signal('');

  // ── SLA policies
  protected readonly slaPolicies = signal<SlaPolicyDto[]>([]);
  protected readonly slaPoliciesLoading = signal(false);

  // ── Undo/redo stacks
  private undoStack: DesignerHistory[] = [];
  private redoStack: DesignerHistory[] = [];

  // ── Clipboard
  protected readonly clipboard = signal<CanvasNode | null>(null);

  // ── Multi-select
  protected readonly selectedNodeIds = signal<string[]>([]);
  protected readonly selectedNodes = computed(() =>
    this.nodes().filter((n) => this.selectedNodeIds().includes(n.id)),
  );

  // ── Marquee
  protected readonly marquee = signal<{ x: number; y: number; w: number; h: number } | null>(null);
  private marqueeStartPos: {
    clientX: number;
    clientY: number;
    canvasX: number;
    canvasY: number;
  } | null = null;

  // ── Context menu
  protected readonly contextMenu = signal<{
    x: number;
    y: number;
    canvasX?: number;
    canvasY?: number;
    nodeId?: string;
    edgeId?: string;
  } | null>(null);

  // ── Properties modal
  // Opening is an explicit user action (click, diagnostic, context menu); closing never touches the selection, the
  // pan/zoom or the draft, so the same element reopens exactly as it was left.
  private static nextPropertiesModalId = 0;
  private readonly propertiesModalId = WorkflowDesignerComponent.nextPropertiesModalId++;
  protected readonly propertiesTitleId = `wf-properties-title-${this.propertiesModalId}`;
  protected readonly propertiesBodyId = `wf-properties-body-${this.propertiesModalId}`;
  protected readonly propertiesModal = viewChild<TemplateRef<unknown>>('propertiesModal');
  protected readonly propertiesOpen = signal(false);
  protected readonly inspectorVisible = computed(
    () => this.propertiesOpen() && (!!this.selectedNode() || !!this.selectedEdge()),
  );
  /** Deleting the selected element (or undo removing it) leaves nothing to show, so the modal closes with it. */
  private readonly closePropertiesWithoutSelection = effect(() => {
    if (this.selectedNode() || this.selectedEdge()) return;
    untracked(() => {
      if (!this.propertiesOpen()) return;
      this.propertiesOpen.set(false);
      this.restoreCanvasFocus();
    });
  });
  protected propertiesHeading(): { kind: string; title: string } {
    const node = this.selectedNode();
    if (node) {
      const kind = this.friendlyType(node.type);
      return { kind, title: node.name || kind };
    }
    const edge = this.selectedEdge();
    if (!edge) return { kind: '', title: '' };
    return {
      kind: this.locale.isRtl() ? 'مسار' : 'Route',
      title: `${this.getNodeName(edge.fromNodeId)} → ${this.getNodeName(edge.toNodeId)}`,
    };
  }
  /**
   * Opens (or re-targets) Properties for the current selection and moves focus to its title. Focus is placed here rather
   * than by the focus trap's auto-capture so a diagnostic can still send it on to the field that needs attention.
   */
  private openProperties(): void {
    this.propertiesOpen.set(true);
    this.focusPropertiesTitle();
  }
  protected closeProperties(): void {
    if (!this.propertiesOpen()) return;
    this.propertiesOpen.set(false);
    if (!this.guided()) this.restoreCanvasFocus();
    else if (this.guideReturnFocus?.isConnected) {
      const target = this.guideReturnFocus;
      afterNextRender(() => target.focus(), { injector: this.childFocusInjector });
    } else this.focusGuideHeading();
  }
  protected onPropertiesKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    // Topmost first: Escape must not also reach the canvas, a parent designer or its child-workflow window.
    event.preventDefault();
    event.stopPropagation();
    this.closeProperties();
  }
  /** Focus can be dropped (a button that disappeared); Escape then still closes the visible, topmost Properties. */
  @HostListener('document:keydown.escape', ['$event'])
  protected onOrphanedEscape(event: Event): void {
    if (
      event.defaultPrevented ||
      event.target !== document.body ||
      !this.inspectorVisible() ||
      this.activeChild() ||
      this.slaEditor() ||
      this.formPreview() ||
      !this.host.nativeElement.getClientRects().length
    )
      return;
    event.preventDefault();
    this.closeProperties();
  }
  private propertiesPointerStartedOnBackdrop = false;
  protected onPropertiesBackdropDown(event: MouseEvent): void {
    this.propertiesPointerStartedOnBackdrop = event.target === event.currentTarget;
  }
  /** Only a press that both starts and ends on the backdrop closes it, so a text selection dragged out of a field never does. */
  protected onPropertiesBackdropClick(event: MouseEvent): void {
    const closes = this.propertiesPointerStartedOnBackdrop && event.target === event.currentTarget;
    this.propertiesPointerStartedOnBackdrop = false;
    if (closes) this.closeProperties();
  }
  private focusPropertiesTitle(): void {
    afterNextRender(
      () => {
        const body = this.editorElement(this.propertiesBodyId);
        if (body) body.scrollTop = 0;
        this.editorElement(this.propertiesTitleId)?.focus({ preventScroll: true });
      },
      { injector: this.childFocusInjector },
    );
  }
  /** Back on the canvas, land on the element that was being edited rather than on the page. */
  private restoreCanvasFocus(): void {
    afterNextRender(
      () => {
        const own = (attribute: string, id: string | null): SVGElement | undefined =>
          id
            ? Array.from(
                this.host.nativeElement.querySelectorAll<SVGElement>(
                  `[${attribute}="${CSS.escape(id)}"]`,
                ),
              ).find((element) => this.ownsElement(element))
            : undefined;
        const target: HTMLElement | SVGElement | undefined | null =
          own('data-node-id', this.selectedNodeId()) ??
          own('data-edge-id', this.selectedEdgeId()) ??
          this.canvasScrollRef?.nativeElement;
        target?.focus({ preventScroll: true });
      },
      { injector: this.childFocusInjector },
    );
  }
  /** A node drag ends in a click on the node; that click must select it without opening Properties. */
  private nodeDragMoved = false;

  // ── Tool mode
  protected readonly activeTool = signal<'select' | 'pan'>('select');

  // ── Onboarding / tour
  protected readonly onboardingDismissed = signal(false);
  protected readonly showTour = signal(false);
  protected readonly tourStep = signal(0);
  protected readonly tourTotal = 6;
  protected readonly tourDots = [0, 1, 2, 3, 4, 5] as const;
  protected readonly showOnboarding = computed(
    () => this.nodes().length === 0 && !this.isLoading() && !this.onboardingDismissed(),
  );
  protected readonly tourProgressPct = computed(() =>
    Math.round(((this.tourStep() + 1) / this.tourTotal) * 100),
  );

  // ── Palette collapse
  protected readonly paletteCollapsed = signal(
    typeof window !== 'undefined' && window.innerWidth <= 900,
  );

  // ── Fullscreen (covers admin shell with fixed overlay)
  protected readonly isFullscreen = signal(false);

  // ── Quick-add node picker
  protected readonly quickAddSourceId = signal<string | null>(null);

  // ── Bottom drawer height (resizable)
  protected readonly drawerHeight = signal(260);
  protected readonly MIN_DRAWER_H = 120;
  protected readonly MAX_DRAWER_H = 500;

  // ── Resize state (mutable – updated at 60fps, not signals)
  private drawerResizing = false;
  private drawerResizeStartY = 0;
  private drawerResizeStartH = 0;

  // ── Seed IDs (for GUID panel)

  // ── Expose constants to template
  protected readonly collapsedChildren = signal<Record<string, string>>({});
  protected childVersion(n: CanvasNode): string {
    return n.type === 'MainActivity'
      ? String(this.parseConfig(n.configurationJson || '{}')['versionId'] || '')
      : '';
  }
  protected childExpanded(n: CanvasNode): boolean {
    if (this.hierarchical()) return false;
    const version = this.childVersion(n);
    return !!version && this.collapsedChildren()[n.id] !== version;
  }
  protected nodeWidth(n: CanvasNode): number {
    return this.childExpanded(n) ? 560 : NODE_W;
  }
  protected nodeHeight(n: CanvasNode): number {
    return this.childExpanded(n) ? 440 : this.childVersion(n) ? 112 : NODE_H;
  }
  protected toggleChild(n: CanvasNode): void {
    this.collapsedChildren.update((c) => ({
      ...c,
      [n.id]: this.childExpanded(n) ? this.childVersion(n) : '',
    }));
    this.makeRoomForChildren();
  }
  private makeRoomForChildren(): void {
    const nodes = this.nodes();
    const overlaps = nodes.some(
      (a) =>
        this.childExpanded(a) &&
        nodes.some((b) => {
          if (a.id === b.id) return false;
          const x = this.nodeBounds(a),
            y = this.nodeBounds(b);
          return (
            x.x < y.x + y.w + 24 &&
            x.x + x.w + 24 > y.x &&
            x.y < y.y + y.h + 24 &&
            x.y + x.h + 24 > y.y
          );
        }),
    );
    if (!overlaps) return;
    const positions = layoutWorkflowGraph(
      nodes.map((n) => ({ ...n, width: this.nodeWidth(n), height: this.nodeHeight(n) })),
      this.edges(),
    );
    this.nodes.update((all) => all.map((n) => ({ ...n, ...positions[n.id] })));
  }
  protected readonly NODE_W = NODE_W;
  protected readonly NODE_H = NODE_H;
  protected readonly GATEWAY_R = GATEWAY_R;

  ngOnInit(): void {
    if (this.route.snapshot?.queryParamMap?.get('editor') === 'guided') {
      this.authoringStep.set('setup');
      this.settingsOpen.set(true);
    }
    this.propsForm.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.applyProps());
    this.edgeForm.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.applyEdgeProps());
    if (this.editorContext) {
      // The toolbar Save of an ancestor calls this: it must reach the forms and child designers nested below too.
      this.moreInfoOpen.set(!!this.editorContext.moreInfoRequested);
      this.editorContext.showMoreInfo = () => this.moreInfoOpen.set(true);
      this.editorContext.save = () => this.saveEditors();
      this.editorContext.resolveLeave = () => this.resolveLeave();
      this.editorContext.hasDirtyForms = () => this.hasDirtyForms();
    }
    const open = (definitionId: string, versionId: string) => {
      this.definitionId.set(definitionId);
      this.versionId.set(versionId);
      this.selectedNodeId.set(null);
      this.selectedEdgeId.set(null);
      this.selectedNodeIds.set([]);
      this.checkCancelled.next();
      this.validationResult.set(null);
      this.saveStatus.set('saved');
      this.saveFailure.set('');
      this.editRevision++;
      this.checkState.set('idle');
      this.undoStack = [];
      this.redoStack = [];
      this.loadVersion();
      this.loadDefinitionName();
    };
    if (this.editorContext) open(this.editorContext.definitionId, this.editorContext.versionId);
    else
      this.route.paramMap
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe((params) =>
          open(params.get('definitionId') ?? '', params.get('versionId') ?? ''),
        );
    this.loadActionCatalog();
    this.loadSlaPolicies();

    this.checkEdits
      .pipe(
        debounceTime(600),
        switchMap(() => {
          const versionId = this.versionId();
          const editId = this.editRevision;
          if (!this.routingV4() || this.isReadonly()) return of(null);
          const state: CanvasState = {
            nodes: this.nodes(),
            edges: this.edges(),
            variables: this.variables(),
            workspace: this.workspace(),
          };
          return this.routingApi
            .validateDesign(
              this.definitionId(),
              versionId,
              buildNWFMXml(state),
              JSON.stringify(state),
              editId,
            )
            .pipe(
              takeUntil(this.checkCancelled),
              map((response) => ({ response, versionId, editId })),
              catchError(() => {
                if (versionId === this.versionId() && editId === this.editRevision)
                  this.checkState.set('error');
                return of(null);
              }),
            );
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((value) => {
        if (
          !value ||
          value.versionId !== this.versionId() ||
          value.editId !== this.editRevision ||
          value.response.editId !== value.editId
        )
          return;
        this.validationResult.set(value.response.result);
        this.checkState.set(value.response.result.isValid ? 'ready' : 'issues');
      });
    this.autosave$.pipe(debounceTime(800), takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      if (this.saveStatus() !== 'saved') this.saveToBackend().subscribe({ error: () => undefined });
    });
  }

  ngOnDestroy(): void {
    this.setFullscreen(false);
  }

  @HostListener('window:beforeunload', ['$event'])
  onBeforeUnload(event: BeforeUnloadEvent): void {
    // Unsaved form designs — open or minimized, at any depth — count as much as the workflow itself.
    if (this.saveStatus() !== 'saved' || this.hasDirtyForms()) event.preventDefault();
  }

  protected toggleFullscreen(): void {
    this.setFullscreen(!this.isFullscreen());
  }

  private setFullscreen(on: boolean): void {
    this.isFullscreen.set(on);
    if (!this.editorContext) document.body.style.overflow = on ? 'hidden' : '';
  }

  // ── Load ─────────────────────────────────────────────────────────────────

  private loadVersion(): void {
    this.isLoading.set(true);
    const requestedVersion = this.versionId();
    this.versionsService
      .getById(this.definitionId(), requestedVersion)
      .pipe(
        switchMap((v) => {
          let workspace: { designerVersion?: number } = {};
          try {
            workspace = JSON.parse(v.workspaceJson || '{}');
          } catch {
            /* Invalid settings are reported by validation. */
          }
          if (v.status !== 'Draft' || workspace.designerVersion !== 3) return of(v);
          return this.routingApi.context(this.definitionId(), requestedVersion).pipe(
            switchMap((context) => {
              if (!context.enabled) return of(v);
              return this.routingApi
                .prepare(this.definitionId(), requestedVersion, context.revision)
                .pipe(
                  switchMap(() =>
                    this.versionsService.getById(this.definitionId(), requestedVersion),
                  ),
                );
            }),
          );
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (v) => {
          if (this.versionId() !== requestedVersion) return;
          this.version.set(v);
          this.serverRevision =
            (v as WorkflowVersionDetailDto & { revision?: string }).revision || '';
          try {
            this.workspace.set(
              v.workspaceJson ? normalizeWorkspaceSettings(JSON.parse(v.workspaceJson)) : undefined,
            );
          } catch {
            this.workspace.set(undefined);
          }
          this.activityLocked.set(
            this.workspace()?.kind === 'Main' && !!this.workspace()?.fieldActivityTypeId,
          );
          if (this.authoringStep() === 'steps') this.loadChildOutlines();
          this.isLoading.set(false);
          this.initCanvasFromVersion(v);
          if (this.routingV4()) void this.refreshRoutingContext();
          if (v.status === 'Draft' && this.workspace()) {
            this.workspace.update((w) => ({
              ...w!,
              designerVersion: w?.designerVersion === 4 ? 4 : w?.designerVersion === 3 ? 3 : 2,
            }));
            this.ensureSimpleActions();
            this.convertEmbeddedEvents();
          }
          this.relayoutIfCollapsed();
          this.makeRoomForChildren();
          if (this.routingV4() && v.status === 'Draft') this.retryDesignCheck();
          if (v.status !== 'Draft') {
            this.xmlContent.set(
              buildNWFMXml({
                nodes: this.nodes(),
                edges: this.edges(),
                variables: this.variables(),
                workspace: this.workspace(),
              }),
            );
          }
        },
        error: (err: { error?: { message?: string } }) => {
          this.loadError.set(err?.error?.message ?? 'Failed to load version.');
          this.isLoading.set(false);
        },
      });
  }

  private initCanvasFromVersion(v: WorkflowVersionDetailDto): void {
    if (v.designerJson) {
      try {
        const state = JSON.parse(v.designerJson) as CanvasState;
        const merged = this.mergeWithBackend(state, v);
        this.nodes.set(
          merged.nodes.map((n) => ({
            ...n,
            configurationJson: n.configurationJson ?? '',
            actionKey: n.actionKey ?? '',
            assignmentKey: n.assignmentKey ?? '',
            assignmentGroupId: n.assignmentGroupId ?? '',
            assignmentPurpose: n.assignmentPurpose ?? '',
            outcomes: n.outcomes ?? [],
            actions: n.actions ?? [],
          })),
        );
        this.edges.set(
          merged.edges.map((e) => ({
            ...e,
            labelEn: e.labelEn ?? '',
            labelAr: e.labelAr ?? '',
            descriptionEn: e.descriptionEn ?? '',
          })),
        );
        this.variables.set(state.variables?.length ? state.variables : this.projectVariables(v));
        return;
      } catch {
        /* fall through */
      }
    }

    this.nodes.set((v.activities ?? []).map((a, i) => this.activityToCanvasNode(a, i)));
    this.edges.set(this.transitionsToEdges(v));
    this.variables.set(this.projectVariables(v));
  }

  private projectVariables(v: WorkflowVersionDetailDto): CanvasVariable[] {
    return (v.variables ?? []).map((variable) => ({
      id: variable.id || crypto.randomUUID(),
      variableKey: variable.variableKey || '',
      name: variable.name || '',
      nameAr: variable.nameAr || '',
      dataType: (variable.dataType || 'String') as CanvasVariable['dataType'],
      defaultValue: variable.defaultValue || '',
      isRequired: !!variable.isRequired,
      isSensitive: !!variable.isSensitive,
      description: variable.description || '',
      descriptionAr: variable.descriptionAr || '',
    }));
  }

  private activityToCanvasNode(a: ActivityDefinitionDto, i: number): CanvasNode {
    const fallbackX = 120 + (i % 3) * 280;
    const fallbackY = 100 + Math.floor(i / 3) * 260;
    return {
      id: a.id ?? `activity-${i}`,
      nodeKey: a.nodeKey ?? `node-${i}`,
      type: (a.activityType as NodeType) ?? 'UserTask',
      name: a.name ?? '',
      nameAr: a.nameAr ?? '',
      actionKey: a.actionKey ?? '',
      assignmentKey: a.assignmentRules?.[0]?.assignmentKey ?? '',
      assignmentGroupId: a.assignmentRules?.[0]?.referenceId ?? '',
      assignmentPurpose:
        (a.assignmentRules?.[0] as { assignmentPurpose?: string } | undefined)?.assignmentPurpose ??
        '',
      configurationJson: a.configurationJson ?? '',
      x: a.positionX ?? fallbackX,
      y: a.positionY ?? fallbackY,
      outcomes: (a.outcomes ?? []).map((o) => ({
        id: o.id ?? '',
        key: o.outcomeKey ?? '',
        label: o.name ?? '',
        labelAr: o.nameAr ?? '',
        description: o.description ?? '',
        descriptionAr: o.descriptionAr ?? '',
        sortOrder: o.sortOrder ?? 0,
        isDefault: o.isDefault ?? false,
        requiresComment: o.requiresComment ?? false,
        requiresAttachment: o.requiresAttachment ?? false,
        isActive: o.isActive ?? true,
        resultValue: o.resultValue ?? '',
      })),
      actions: (a.actions ?? []).map((ac) => ({
        id: ac.id ?? '',
        actionKey: ac.actionKey ?? '',
        executionTrigger: String(ac.executionTrigger ?? 'OnComplete'),
        outcomeKey: ac.outcomeKey ?? '',
        conditionExpression: ac.conditionExpression ?? '',
        sequence: ac.sequence ?? 0,
        inputMappingJson: ac.inputMappingJson ?? '',
        outputMappingJson: ac.outputMappingJson ?? '',
        failurePolicy: String(ac.failurePolicy ?? 'Continue'),
        retryCount: ac.retryCount ?? 0,
        retryDelaySeconds: ac.retryDelaySeconds ?? 0,
        timeoutSeconds: ac.timeoutSeconds ?? 0,
        isActive: ac.isActive ?? true,
      })),
    };
  }

  private transitionsToEdges(v: WorkflowVersionDetailDto): CanvasEdge[] {
    return (v.transitions ?? []).map((t, i) => ({
      id: t.id ?? `transition-${i}`,
      fromNodeId: t.fromActivityDefinitionId ?? '',
      toNodeId: t.toActivityDefinitionId ?? '',
      transitionKey: t.transitionKey ?? `t-${i}`,
      labelEn: '',
      labelAr: '',
      descriptionEn: '',
      outcomeKey: t.transitionKey ?? `t-${i}`,
      conditionExpression: t.conditionExpression ?? '',
      isDefault: t.isDefault ?? false,
      priority: t.priority ?? 0,
    }));
  }

  private mergeWithBackend(state: CanvasState, v: WorkflowVersionDetailDto): CanvasState {
    const activities = v.activities ?? [];
    const idMap = mapCanvasIdsToActivities(state.nodes, activities);
    const keptKeys = new Set(state.nodes.filter((n) => idMap.has(n.id)).map((n) => n.nodeKey));

    // A published version shows what was published: publication adds the SLA snapshot to each activity's
    // configuration, which the saved canvas never contained.
    const published =
      v.status !== 'Draft' ? new Map(activities.map((a) => [a.id, a.configurationJson])) : null;
    const nodes: CanvasNode[] = [];
    for (const n of state.nodes) {
      const backendId = idMap.get(n.id);
      if (!backendId) continue;
      if ((state as CanvasState & { preparedFromLegacy?: boolean }).preparedFromLegacy) {
        const activity = activities.find((a) => a.id === backendId)!;
        nodes.push({ ...n, ...this.activityToCanvasNode(activity, nodes.length), x: n.x, y: n.y });
        continue;
      }
      const configurationJson = published?.get(backendId);
      nodes.push(
        configurationJson ? { ...n, id: backendId, configurationJson } : { ...n, id: backendId },
      );
    }

    activities.forEach((a, i) => {
      if (!a.id || !a.nodeKey || keptKeys.has(a.nodeKey)) return;
      nodes.push(this.activityToCanvasNode(a, i));
    });

    const nodeIds = new Set(nodes.map((n) => n.id));
    const remapped = state.edges
      .map((e) => ({
        ...e,
        fromNodeId: idMap.get(e.fromNodeId) ?? e.fromNodeId,
        toNodeId: idMap.get(e.toNodeId) ?? e.toNodeId,
      }))
      .filter((e) => nodeIds.has(e.fromNodeId) && nodeIds.has(e.toNodeId));

    const edges = remapped.length > 0 ? remapped : this.transitionsToEdges(v);
    return { nodes, edges, variables: state.variables ?? [] };
  }

  private relayoutIfCollapsed(): void {
    if (!nodesAreCollapsed(this.nodes())) return;
    const posMap = layoutWorkflowGraph(
      this.nodes().map((n) => ({ ...n, width: this.nodeWidth(n), height: this.nodeHeight(n) })),
      this.edges(),
    );
    this.nodes.update((all) => all.map((n) => (posMap[n.id] ? { ...n, ...posMap[n.id] } : n)));
    this.resetView();
    if (!this.isReadonly()) this.markUnsaved();
  }

  // ── Action catalog ────────────────────────────────────────────────────────

  private loadActionCatalog(): void {
    this.catalogLoading.set(true);
    this.catalogService
      .getAll()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (entries) => {
          this.actionCatalog.set(entries);
          this.catalogLoading.set(false);
        },
        error: () => this.catalogLoading.set(false),
      });
  }

  private loadDefinitionName(): void {
    const defId = this.definitionId();
    if (!defId) return;
    this.definitionsService
      .getById(defId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (d) => {
          this.definitionName.set(d.name ?? '');
          const orgId = d.organizationId ?? '';
          this.organizationId.set(orgId);
          if (orgId) this.loadAssignmentGroups(orgId);
        },
        error: () => {},
      });
  }

  private loadAssignmentGroups(orgId: string): void {
    this.assignmentGroupsLoading.set(true);
    this.bindingsService
      .listOrgGroups(orgId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (groups) => {
          this.assignmentGroups.set(groups.filter((g) => g.isActive !== false));
          this.assignmentGroupsLoading.set(false);
        },
        error: () => this.assignmentGroupsLoading.set(false),
      });
  }

  protected assignmentGroupLabel(group: WorkflowAssignmentGroupDto): string {
    return group.name || group.code || group.id || '';
  }

  protected selectedAssignmentGroupName(groupId: string | null | undefined): string {
    if (!groupId) return '';
    const g = this.assignmentGroups().find((x) => x.id === groupId);
    return g ? this.assignmentGroupLabel(g) : '';
  }

  protected onAssignmentGroupChange(groupId: string): void {
    const g = this.assignmentGroups().find((x) => x.id === groupId);
    this.propsForm.patchValue({
      assignmentGroupId: groupId,
      assignmentKey: g?.code ?? '',
    });
  }

  protected readonly selectedAssignmentRoleIds = computed(() => {
    const values = this.parseConfig(this.selectedNode()?.configurationJson || '{}')[
      'assignmentRoleIds'
    ];
    return Array.isArray(values) ? values.filter((id): id is string => typeof id === 'string') : [];
  });
  protected onAssignmentRolesChange(roleIds: string[]): void {
    if (this.isReadonly()) return;
    const node = this.selectedNode();
    if (!node) return;
    this.pushUndo();
    const configuration: Record<string, unknown> = {
      ...this.parseConfig(node.configurationJson || '{}'),
      assignmentRoleIds: roleIds,
    };
    this.propsForm.patchValue(
      {
        assignmentGroupId: '',
        assignmentKey: '',
        assignmentPurpose: '',
        fallbackAssignmentKey: '',
      },
      { emitEvent: false },
    );
    delete configuration['fallbackAssignmentKey'];
    this.nodes.update((nodes) =>
      nodes.map((n) =>
        n.id === node.id
          ? {
              ...n,
              configurationJson: JSON.stringify(configuration),
              assignmentGroupId: '',
              assignmentKey: '',
              assignmentPurpose: '',
            }
          : n,
      ),
    );
    this.markUnsaved();
  }

  private loadSlaPolicies(): void {
    this.slaPoliciesLoading.set(true);
    this.slaPoliciesService
      .getAll()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (policies) => {
          this.slaPolicies.set(policies.filter((p) => p.isActive));
          this.slaPoliciesLoading.set(false);
        },
        error: () => this.slaPoliciesLoading.set(false),
      });
  }

  // ── Copy to clipboard helper ──────────────────────────────────────────────

  protected copyIdToClipboard(id: string): void {
    navigator.clipboard.writeText(id).then(
      () => this.toast.success('Copied to clipboard'),
      () => this.toast.error('Copy failed'),
    );
  }

  protected startGuidedTour(): void {
    this.showTour.set(true);
    this.tourStep.set(0);
  }

  protected finishTour(): void {
    this.showTour.set(false);
  }

  protected dismissOnboarding(): void {
    this.onboardingDismissed.set(true);
    this.showTour.set(false);
  }

  protected nextTourStep(): void {
    if (this.tourStep() < this.tourTotal - 1) this.tourStep.update((s) => s + 1);
  }

  protected prevTourStep(): void {
    if (this.tourStep() > 0) this.tourStep.update((s) => s - 1);
  }

  protected goToTourStep(step: number): void {
    if (step >= 0 && step < this.tourTotal) this.tourStep.set(step);
  }

  protected addStartNode(): void {
    if (this.isReadonly()) return;
    const id = crypto.randomUUID();
    const node: CanvasNode = {
      id,
      nodeKey: 'start',
      type: 'Start',
      name: 'Start',
      nameAr: 'البداية',
      actionKey: '',
      assignmentKey: '',
      assignmentGroupId: '',
      assignmentPurpose: '',
      configurationJson: '',
      x: 200,
      y: 200,
      outcomes: [],
      actions: [],
    };
    this.pushUndo();
    this.nodes.update((ns) => [...ns, node]);
    this.ensureSimpleActions();
    this.markUnsaved();
  }

  // ── Publish / Clone / Retire ──────────────────────────────────────────────

  protected publishVersion(): void {
    if (this.publishing() || this.isReadonly() || this.blockedByScopeEntry()) return;
    const v = this.version();
    if (!v) return;
    this.publishing.set(true);
    this.saveToBackend()
      .pipe(
        switchMap(() => this.versionsService.validate(this.definitionId(), this.versionId())),
        switchMap((result) => {
          this.validationResult.set(result);
          this.bottomTab.set('validation');
          this.showBottomDrawer.set(true);
          if (!result.isValid) {
            this.toast.error(
              this.translate.instant('workflow.designer.publish_blocked', {
                count: result.errors?.length ?? 0,
              }),
            );
            return throwError(() => result);
          }
          return this.versionsService.publish(this.definitionId(), this.versionId());
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (published) => {
          this.version.set({ ...v, status: published.status });
          this.publishing.set(false);
          this.editorContext?.changed(this.versionId());
          this.toast.success(this.translate.instant('workflow.designer.publish_ok'));
        },
        error: (err: unknown) => {
          this.publishing.set(false);
          if (err && typeof err === 'object' && 'isValid' in err) return;
          this.toast.error(
            workflowApiErrorMessage(err, this.translate, 'workflow.designer.publish_failed'),
          );
        },
      });
  }

  protected cloneVersion(): void {
    if (this.cloning()) return;
    this.cloning.set(true);
    this.versionsService
      .clone(this.definitionId(), this.versionId())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (cloned) => {
          this.cloning.set(false);
          if (this.editorContext && cloned.id) {
            this.versionId.set(cloned.id);
            this.loadVersion();
            this.editorContext.changed(cloned.id);
            return;
          }
          this.toast.success('Draft clone created. Opening…');
          this.router.navigate([
            '/admin/workflow/definitions',
            this.definitionId(),
            'versions',
            cloned.id,
            'designer',
          ]);
        },
        error: (err: { error?: { message?: string } }) => {
          this.cloning.set(false);
          this.toast.error(err?.error?.message ?? 'Clone failed.');
        },
      });
  }

  protected retireVersion(): void {
    if (this.retiring()) return;
    if (!confirm('Retire this version? It will no longer be usable for new bindings.')) return;
    this.retiring.set(true);
    this.versionsService
      .retire(this.definitionId(), this.versionId())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (retired) => {
          this.version.update((v) => (v ? { ...v, status: retired.status } : v));
          this.retiring.set(false);
          this.toast.success('Version retired.');
        },
        error: (err: { error?: { message?: string } }) => {
          this.retiring.set(false);
          this.toast.error(err?.error?.message ?? 'Retire failed.');
        },
      });
  }

  // ── Toolbar actions ──────────────────────────────────────────────────────

  protected async save(): Promise<void> {
    if (this.blockedByScopeEntry()) return;
    try {
      await this.saveEditors();
    } catch {
      /* The failed editor reports its save error. */
    }
  }

  private async saveEditors(): Promise<void> {
    // Saving never publishes or closes a form window; an unsaved form design is kept as its draft.
    for (const child of this.childWindows()) {
      if (child.formContext) {
        if (child.formContext.isDirty?.() && !(await child.formContext.saveDraft?.()))
          throw new Error('The form draft could not be saved.');
      } else await child.inputs.editorContext?.save?.();
    }
    await firstValueFrom(this.saveToBackend());
  }

  private saveToBackend(): Observable<WorkflowVersionDto | null> {
    return defer(() => this.persistDraft());
  }

  private async persistDraft(): Promise<WorkflowVersionDto | null> {
    if (this.isReadonly()) return null;
    if (this.activeSave) {
      const versionId = this.savingVersion;
      const result = await this.activeSave;
      return versionId === this.versionId() ? result : this.persistDraft();
    }
    this.savingVersion = this.versionId();
    this.activeSave = this.drainDraftSaves(this.definitionId(), this.versionId());
    try {
      return await this.activeSave;
    } finally {
      this.activeSave = null;
    }
  }

  private async drainDraftSaves(
    definitionId: string,
    versionId: string,
  ): Promise<WorkflowVersionDto | null> {
    let result: WorkflowVersionDto | null = null;
    try {
      // Serialize requests and drain edits made during an in-flight save. An older response
      // must never mark a newer edit saved or overwrite it with a later-arriving request.
      while (this.versionId() === versionId && !this.isReadonly()) {
        this.ensureSimpleActions();
        const revision = this.editRevision;
        const state: CanvasState = {
          nodes: this.nodes(),
          edges: this.edges(),
          variables: this.variables(),
          workspace: this.workspace(),
        };
        this.saveStatus.set('saving');
        result = await firstValueFrom(
          this.versionsService.saveXml(
            definitionId,
            versionId,
            buildNWFMXml(state),
            JSON.stringify(state),
            this.serverRevision,
          ),
        );
        if (this.versionId() !== versionId) return result;
        this.serverRevision =
          (result as WorkflowVersionDto & { revision?: string }).revision || this.serverRevision;
        if (state.workspace?.kind === 'Main' && state.workspace.fieldActivityTypeId)
          this.activityLocked.set(true);
        if (revision === this.editRevision) {
          this.saveStatus.set('saved');
          this.saveFailure.set('');
          if (this.routingV4())
            this.routingApi
              .context(definitionId, versionId)
              .pipe(takeUntilDestroyed(this.destroyRef))
              .subscribe({
                next: (context) => {
                  if (this.versionId() === versionId && revision === this.editRevision)
                    this.routingContext.set(context);
                },
                error: () => undefined,
              });
          return result;
        }
      }
      return result;
    } catch (error) {
      if (this.versionId() === versionId) {
        const message = workflowApiErrorMessage(
          error,
          this.translate,
          'workflow.designer.save_failed',
        );
        this.saveStatus.set('error');
        if (message !== this.saveFailure()) this.toast.error(message);
        this.saveFailure.set(message);
      }
      throw new Error('save-failed', { cause: error });
    }
  }

  protected validate(): void {
    if (this.blockedByScopeEntry()) return;
    if (this.routingV4()) {
      this.reviewIssues();
      this.retryDesignCheck();
      return;
    }
    if (this.validating()) return;
    this.validating.set(true);
    this.saveToBackend()
      .pipe(
        switchMap(() => this.versionsService.validate(this.definitionId(), this.versionId())),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (result) => {
          this.validating.set(false);
          this.validationResult.set(result);
          this.bottomTab.set('validation');
          this.showBottomDrawer.set(true);
          if (result.isValid) {
            this.toast.success(this.translate.instant('workflow.designer.validate_ok'));
          } else {
            this.toast.error(
              this.translate.instant('workflow.designer.validate_failed', {
                count: result.errors?.length ?? 0,
              }),
            );
          }
        },
        error: () => {
          this.validating.set(false);
          this.toast.error(this.translate.instant('workflow.designer.validate_failed_generic'));
        },
      });
  }

  protected openVariablesDrawer(): void {
    this.bottomTab.set('variables');
    this.showBottomDrawer.set(true);
  }

  protected switchTab(tab: 'designer' | 'xml'): void {
    if (tab === 'xml') {
      this.xmlContent.set(
        buildNWFMXml({
          nodes: this.nodes(),
          edges: this.edges(),
          variables: this.variables(),
          workspace: this.workspace(),
        }),
      );
    }
    this.activeTab.set(tab);
  }

  protected copyXml(): void {
    const xml = this.xmlContent();
    if (!xml) return;
    navigator.clipboard.writeText(xml).then(
      () => {
        this.xmlCopied.set(true);
        this.toast.success(this.translate.instant('workflow.designer.xml_copied'));
        window.setTimeout(() => this.xmlCopied.set(false), 2000);
      },
      () => this.toast.error(this.translate.instant('workflow.designer.xml_copy_failed')),
    );
  }

  protected dismissConnectGuide(): void {
    this.connectGuideDismissed.set(true);
  }

  // ── Canvas interactions ──────────────────────────────────────────────────

  private convertEmbeddedEvents(): void {
    const added: CanvasNode[] = [];
    this.nodes.update((nodes) =>
      nodes.map((n) => {
        const c = this.parseConfig(n.configurationJson) as DesignerActivityConfiguration;
        if (!Array.isArray(c.events) || !c.events.length) return n;
        const remaining = [];
        for (const ev of c.events) {
          if (!['Http', 'Soap', 'Sms', 'Email'].includes(ev.kind)) {
            remaining.push(ev);
            continue;
          }
          const key = 'event_' + n.id.replaceAll('-', '') + '_' + String(ev.id).replaceAll('-', '');
          added.push({
            id: key,
            nodeKey: key,
            type: ev.kind === 'Email' ? 'NotificationTask' : 'ServiceTask',
            name: ev.name || ev.kind,
            nameAr: '',
            actionKey: ev.kind === 'Email' ? '' : 'http.request',
            assignmentKey: '',
            assignmentGroupId: '',
            assignmentPurpose: '',
            outcomes: [],
            actions: [],
            x: n.x + 300,
            y: n.y + 140 + added.length * 120,
            configurationJson: JSON.stringify({
              ...ev.configuration,
              protocol: ev.kind === 'Http' ? 'Rest' : ev.kind,
              required: ev.required ?? ['Http', 'Soap'].includes(ev.kind),
              ...(ev.kind === 'Email' ? { channels: 'Email', failurePolicy: 'Retry' } : {}),
              triggerBinding: { sourceNodeKey: n.nodeKey, trigger: ev.trigger },
            }),
          });
        }
        return { ...n, configurationJson: JSON.stringify({ ...c, events: remaining }) };
      }),
    );
    if (added.length) {
      this.nodes.update((nodes) => [...nodes, ...added]);
      this.markUnsaved();
    }
  }
  private ensureSimpleActions(): void {
    if (!this.workspace() || this.isReadonly()) return;
    this.nodes.update((nodes) =>
      nodes.map((n) => {
        if (n.type !== 'UserTask' && n.type !== 'MainActivity') return n;
        if (this.hierarchical() && n.type === 'MainActivity') return { ...n, outcomes: [] };
        if (n.outcomes.some((o) => !['APPROVE', 'REJECT'].includes(o.key))) return n;
        const outcomes: CanvasOutcome[] = ['APPROVE', 'REJECT'].map((key, i) => ({
          ...n.outcomes.find((o) => o.key === key),
          id: n.outcomes.find((o) => o.key === key)?.id || crypto.randomUUID(),
          key,
          label: i ? 'Reject' : 'Accept',
          labelAr: i ? 'رفض' : 'قبول',
          description: '',
          descriptionAr: '',
          sortOrder: i,
          isDefault: i === 0,
          requiresComment: i === 1,
          requiresAttachment: false,
          isActive: true,
          resultValue: key,
        }));
        return { ...n, outcomes };
      }),
    );
  }
  protected businessNodes() {
    return this.nodes().filter((n) => n.type === 'UserTask' || n.type === 'MainActivity');
  }
  protected activityTabKey(event: KeyboardEvent, index: number) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const step = (event.key === 'ArrowRight' ? 1 : -1) * (this.locale.isRtl() ? -1 : 1);
    const tabs = this.userTaskTabs();
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? tabs.length - 1
          : (index + step + tabs.length) % tabs.length;
    this.inspectorTab.set(tabs[next].id);
    (event.target as HTMLElement).parentElement
      ?.querySelectorAll<HTMLButtonElement>('button')
      [next]?.focus();
  }
  protected selectedConfig(): DesignerActivityConfiguration {
    return this.parseConfig(
      this.selectedNode()?.configurationJson || '{}',
    ) as DesignerActivityConfiguration;
  }

  // ── In-place SLA editing ──
  // The editor is modal over the canvas, so the selected activity, pan/zoom and the unsaved draft cannot change underneath it.
  // Saving it writes only the shared SLA rule; the workflow draft stays exactly as it was (still unsaved if it was).
  protected readonly slaEditor = signal<SlaEditorRequest | null>(null);
  protected legacySlaPolicyName(): string {
    const id = this.selectedConfig()?.slaPolicyId as string | undefined;
    return id ? (this.slaPolicies().find((p) => p.id === id)?.name ?? id) : '';
  }
  protected openSlaEditor(request: SlaManageRequest): void {
    const node = this.selectedNode();
    if (!node || this.isReadonly() || !this.workspace()) return;
    const matches = this.nodes().filter(
      (n) =>
        (n.type === 'UserTask' || n.type === 'MainActivity') &&
        (() => {
          const c = this.parseConfig(n.configurationJson || '{}') as Record<string, unknown>;
          return (
            c['departmentCode'] === request.departmentCode &&
            c['fieldActivityCode'] === request.fieldActivityCode
          );
        })(),
    ).length;
    this.slaEditor.set({
      locked: true,
      ...request,
      activityName: node.name || node.nodeKey,
      currentWorkflowMatches: Math.max(matches, 1),
      versionId: this.versionId(),
    });
  }
  protected closeSlaEditor(saved: SlaRule | null): void {
    this.slaEditor.set(null);
    if (saved) this.dropResolvedSlaIssues(saved);
    this.restoreSlaFocus(10);
  }
  /** The SLA tab re-renders while it reloads the rule, so wait briefly for its action before settling on its heading. */
  private restoreSlaFocus(attempts: number): void {
    setTimeout(() => {
      const action = this.editorElement('wf-activity-sla-action');
      if (action || attempts <= 0) (action ?? this.editorElement('wf-activity-sla-title'))?.focus();
      else this.restoreSlaFocus(attempts - 1);
    }, 50);
  }
  /**
   * An active rule satisfies the publish check for every activity with its combination. Re-validating would save the
   * workflow first, so the stale issues are dropped locally instead; the next Validate re-checks everything on the server.
   */
  private dropResolvedSlaIssues(rule: SlaRule): void {
    const result = this.validationResult();
    if (!result?.errors?.length || !rule.isActive) return;
    const covered = new Set(
      this.nodes()
        .filter((n) => {
          const c = this.parseConfig(n.configurationJson || '{}') as Record<string, unknown>;
          return (
            c['departmentCode'] === rule.departmentCode &&
            c['fieldActivityCode'] === rule.fieldActivityCode
          );
        })
        .map((n) => n.nodeKey),
    );
    const errors = result.errors.filter(
      (e) => !(e.code === 'SLA_MATCH_REQUIRED' && e.nodeKey && covered.has(e.nodeKey)),
    );
    if (errors.length !== result.errors.length)
      this.validationResult.set({ ...result, errors, isValid: errors.length === 0 });
  }
  // ── Form tab preview ──
  // Modal over the canvas like the SLA editor: previewing never touches the draft, the selection or pan/zoom.
  protected readonly formPreview = signal<ActivityFormPreviewRequest | null>(null);
  protected openFormPreview(request: ActivityFormPreviewRequest): void {
    this.formPreview.set(request);
  }
  protected closeFormPreview(): void {
    const formId = this.formPreview()?.form.id;
    this.formPreview.set(null);
    setTimeout(() =>
      (
        this.editorElement(`wf-form-preview-${formId}`) ??
        this.editorElement('wf-activity-forms-title')
      )?.focus(),
    );
  }
  /** From the SLA or Form tab's "missing context" state to the General field that still needs a value. */
  protected goToActivityContext(
    field: 'departmentCode' | 'fieldActivityCode' | 'taskTypeId',
  ): void {
    this.inspectorTab.set(field === 'taskTypeId' ? 'general' : 'form');
    this.focusWhenRendered(
      field === 'taskTypeId' ? 'wf-activity-task-type' : 'wf-activity-forms-title',
      10,
    );
  }
  /** General renders after the tab switch, so the field may not exist yet on the first try. */
  private focusWhenRendered(id: string, attempts: number): void {
    setTimeout(() => {
      const field = this.editorElement(id);
      if (field || attempts <= 0) field?.focus();
      else this.focusWhenRendered(id, attempts - 1);
    }, 50);
  }
  private editorElement(id: string): HTMLElement | undefined {
    return Array.from(this.host.nativeElement.querySelectorAll<HTMLElement>('[id]')).find(
      (element) => element.id === id && this.ownsElement(element),
    );
  }
  /** True for this designer's own DOM, false for anything inside a nested (child workflow) designer or outside it. */
  private ownsElement(target: EventTarget | null): boolean {
    const host: HTMLElement = this.host.nativeElement;
    if (!(target instanceof Element) || !host.contains(target)) return false;
    const nearest = target.closest('app-workflow-designer');
    return !nearest || nearest === host || !host.contains(nearest);
  }
  protected eventTriggerLabel(trigger: string) {
    const labels: Record<string, [string, string]> = {
      OnEnter: ['Entry', 'الدخول'],
      OnApprove: ['Accept', 'القبول'],
      OnReject: ['Reject', 'الرفض'],
      OnComment: ['Comment', 'تعليق'],
      OnComplete: ['Completion', 'الاكتمال'],
      OnFailure: ['Failure', 'الفشل'],
      OnSlaReminder: ['SLA reminder', 'تذكير الخدمة'],
      OnSlaBreach: ['Overdue', 'تجاوز المدة'],
    };
    return labels[trigger]?.[this.locale.locale() === 'ar' ? 1 : 0] || trigger;
  }
  protected routingNodes() {
    return this.nodes().filter(
      (n) =>
        [
          'UserTask',
          'MainActivity',
          'End',
          ...(this.hierarchical() ? ['ServiceTask', 'WaitEvent', 'NotificationTask'] : []),
        ].includes(n.type) && !this.parseConfig(n.configurationJson || '{}')['triggerBinding'],
    );
  }
  protected formRouteLinks() {
    const links: {
      id: string;
      path: string;
      label: string;
      x: number;
      y: number;
      source: string;
    }[] = [];
    for (const n of this.nodes())
      for (const step of activityFormSteps(this.parseConfig(n.configurationJson))) {
        const destinations = [
          ...(step.rules ?? []).map((r) => ({
            id: r.id,
            label: r.name,
            destination: r.destination,
          })),
          {
            id: 'otherwise',
            label: this.locale.isRtl() ? 'وإلا' : 'Otherwise',
            destination: step.otherwise,
          },
        ];
        for (const route of destinations) {
          if (route.destination?.kind !== 'Activity') continue;
          const target = this.nodes().find((t) => t.nodeKey === route.destination.target);
          if (!target) continue;
          const x = n.x + 105,
            y = n.y + 84,
            tx = target.x + 105,
            ty = target.y;
          links.push({
            id: n.id + ':' + step.id + ':' + route.id,
            path:
              n.id === target.id
                ? `M ${x} ${y} C ${x + 250} ${y + 100}, ${tx + 250} ${ty - 100}, ${tx} ${ty}`
                : `M ${x} ${y} C ${x} ${y + 80}, ${tx} ${ty - 80}, ${tx} ${ty}`,
            label: (step.name || step.id) + ' / ' + route.label,
            x: (x + tx) / 2,
            y: (y + ty) / 2 + 16,
            source: n.id,
          });
        }
      }
    return links;
  }
  protected openFormRoute(event: MouseEvent, source: string) {
    this.onNodeClick(event, source);
    this.inspectorTab.set('actions');
  }
  protected visualLinks() {
    const links: {
      id: string;
      path: string;
      label: string;
      x: number;
      y: number;
      target: string;
    }[] = [];
    for (const n of this.nodes()) {
      const c = this.parseConfig(n.configurationJson) as DesignerActivityConfiguration;
      const b = c.triggerBinding;
      const source = b ? this.nodes().find((x) => x.nodeKey === b.sourceNodeKey) : n;
      const target = b ? n : this.nodes().find((x) => x.nodeKey === c.rejectTargetNodeKey);
      if (!source || !target) continue;
      const x = source.x + 105,
        y = source.y + 84,
        tx = target.x + 105,
        ty = target.y;
      links.push({
        id: n.id,
        path:
          source.id === target.id
            ? `M ${x} ${y} C ${x + 220} ${y + 100}, ${tx + 220} ${ty - 100}, ${tx} ${ty}`
            : `M ${x} ${y} C ${x} ${y + 60}, ${tx} ${ty - 60}, ${tx} ${ty}`,
        label: b
          ? this.eventTriggerLabel(b.trigger)
          : this.locale.locale() === 'ar'
            ? 'رفض'
            : 'Reject',
        x: (x + tx) / 2,
        y: (y + ty) / 2,
        target: b ? n.id : source.id,
      });
    }
    return links;
  }

  protected addTaskActivity(task: ReferenceItem): void {
    this.addNode('MainActivity', undefined, undefined, undefined, task);
  }

  protected addNode(
    type: NodeType,
    x?: number,
    y?: number,
    protocol?: string,
    task?: ReferenceItem,
  ): void {
    if (this.isReadonly()) return;
    if (
      this.hierarchical() &&
      ((![
        'Start',
        'End',
        'MainActivity',
        'UserTask',
        'ServiceTask',
        'NotificationTask',
        'WaitEvent',
      ].includes(type) &&
        !(this.routingV4() && isRoutingGate(type))) ||
        (type === 'UserTask' && this.workspace()?.kind === 'Main') ||
        (type === 'MainActivity' && this.workspace()?.kind === 'Child'))
    )
      return;
    if (task && (this.workspace()?.kind !== 'Main' || type !== 'MainActivity' || !task.id)) return;
    const count = this.nodes().length;
    const px = x ?? 160 + (count % 4) * 48;
    const py = y ?? 140 + (count % 4) * 48;
    const key = `${type.toLowerCase()}_${crypto.randomUUID()}`;
    const node: CanvasNode = {
      id: crypto.randomUUID(),
      nodeKey: key,
      type,
      name: this.defaultNodeName(type),
      nameAr: '',
      actionKey: '',
      assignmentKey: '',
      assignmentGroupId: '',
      assignmentPurpose: '',
      configurationJson: '',
      x: px,
      y: py,
      outcomes: [],
      actions: [],
    };
    this.pushUndo();
    if (this.hierarchical() && (type === 'UserTask' || type === 'MainActivity')) {
      node.name = type === 'UserTask' ? 'Step' : 'Task Type';
      node.configurationJson = JSON.stringify({
        taskTypeId: type === 'UserTask' ? this.workspace()?.taskTypeId : task?.id,
        // A child workflow cannot hold a classification: its Steps take the one of the Task Type Step it belongs to.
        departmentCode: this.inheritedClassification()?.departmentCode,
        fieldActivityCode: this.inheritedClassification()?.fieldActivityCode,
        ...(this.routingV4() ? {} : { rejectTargetNodeKey: node.nodeKey }),
      });
    }
    if (task) {
      node.name = task.nameEn;
      node.nameAr = task.nameAr || '';
      node.configurationJson = JSON.stringify({
        ...this.parseConfig(node.configurationJson || '{}'),
        taskTypeId: task.id,
      });
    }
    if (type === 'ServiceTask') {
      if (this.hierarchical()) node.name = 'Event';
      node.actionKey = 'http.request';
      node.configurationJson = JSON.stringify({
        protocol: protocol || 'Rest',
        required: protocol !== 'Sms',
        method: 'GET',
        path: '/',
        timeoutSeconds: 30,
        maxAttempts: 3,
        retryDelaySeconds: 10,
      });
    }
    if (protocol === 'Sms') node.name = 'SMS';
    if (type === 'NotificationTask')
      node.configurationJson = JSON.stringify({
        channels: 'Email',
        required: false,
        failurePolicy: 'Retry',
        maxAttempts: 3,
      });
    if (this.routingV4() && isRoutingGate(type)) {
      node.name =
        type === 'ExclusiveGateway' ? 'Condition' : type === 'JoinGateway' ? 'Join / Wait' : 'Fork';
      node.configurationJson = JSON.stringify({
        routing:
          type === 'ExclusiveGateway'
            ? // A new Condition tries its routes in order and the first match wins (contract version 2).
              newConditionRouting()
            : {
                ...routingDefaults(),
                matchMode:
                  type === 'ParallelGateway' || type === 'InclusiveGateway' ? 'All' : 'Unique',
              },
      });
    }
    if (this.routingV4() && (type === 'ParallelGateway' || type === 'InclusiveGateway')) {
      const join: CanvasNode = {
        ...node,
        id: crypto.randomUUID(),
        nodeKey: `join_${crypto.randomUUID()}`,
        type: 'JoinGateway',
        name: 'Wait for branches',
        x: px + 420,
        y: py,
        configurationJson: JSON.stringify({ routing: routingDefaults() }),
      };
      const config = routingDefaults();
      config.matchMode = 'All';
      config.joinNodeKey = join.nodeKey;
      config.routes = [0, 1].map(() => ({
        transitionKey: `route_${crypto.randomUUID()}`,
        always: type === 'ParallelGateway',
        when: { match: 'All', conditions: [], groups: [] },
      }));
      node.configurationJson = JSON.stringify({ routing: config });
      this.nodes.update((ns) => [...ns, join]);
    }
    this.nodes.update((ns) => [...ns, node]);
    this.ensureSimpleActions();
    this.selectedNodeId.set(node.id);
    this.selectedEdgeId.set(null);
    this.inspectorTab.set('general');
    this.patchPropsFromNode(node);
    this.markUnsaved();
    this.openProperties();
  }

  protected onPaletteDragStart(event: DragEvent, type: NodeType, protocol?: string): void {
    event.dataTransfer?.setData('nodeType', type);
    event.dataTransfer?.setData('nodeProtocol', protocol || '');
  }

  protected onCanvasDrop(event: DragEvent): void {
    event.preventDefault();
    const type = event.dataTransfer?.getData('nodeType') as NodeType;
    if (!type) return;
    const svg = this.canvasSvgRef?.nativeElement;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const x = (event.clientX - rect.left - this.panX()) / this.zoom();
    const y = (event.clientY - rect.top - this.panY()) / this.zoom();
    let task: ReferenceItem | undefined;
    const payload = event.dataTransfer?.getData('workflowTaskType');
    if (payload) {
      try {
        task = JSON.parse(payload);
        if (!task || typeof task.id !== 'string' || typeof task.nameEn !== 'string') return;
      } catch {
        return;
      }
    }
    this.addNode(type, x, y, event.dataTransfer?.getData('nodeProtocol'), task);
  }

  protected onCanvasDragOver(event: DragEvent): void {
    event.preventDefault();
  }

  protected onNodeClick(event: Event & { shiftKey?: boolean }, nodeId: string): void {
    event.stopPropagation();
    this.contextMenu.set(null);
    if (this.drawingEdge()) {
      this.finishEdge(nodeId);
      return;
    }

    const node = this.nodes().find((n) => n.id === nodeId);

    if (event.shiftKey) {
      // Shift+click: toggle in multi-select
      const current = this.selectedNodeIds();
      if (current.includes(nodeId)) {
        const next = current.filter((id) => id !== nodeId);
        this.selectedNodeIds.set(next);
        if (next.length > 0) {
          this.selectedNodeId.set(next[next.length - 1]);
          const lastNode = this.nodes().find((n) => n.id === next[next.length - 1]);
          if (lastNode) this.patchPropsFromNode(lastNode);
        } else {
          this.selectedNodeId.set(null);
        }
      } else {
        this.selectedNodeIds.set([...current, nodeId]);
        this.selectedNodeId.set(nodeId);
        if (node) this.patchPropsFromNode(node);
      }
      this.selectedEdgeId.set(null);
      return;
    }

    // Normal click: single-select (clear multi-select)
    const afterDrag = this.nodeDragMoved;
    this.nodeDragMoved = false;
    if (
      this.selectedNodeId() !== nodeId &&
      !WorkflowDesignerComponent.tabsFor(node?.type).some((t) => t.id === this.inspectorTab())
    ) {
      this.inspectorTab.set('general');
    }
    this.selectedNodeIds.set([nodeId]);
    this.selectedNodeId.set(nodeId);
    this.selectedEdgeId.set(null);
    if (node) this.patchPropsFromNode(node);
    if (this.routingV4() && !this.propertyChoices()[this.versionId() + ':' + nodeId])
      this.openPropertySection(this.nextPropertySection() || 'general');
    // Blur property fields so Delete/Backspace shortcuts work immediately
    this.blurActiveField();
    if (event.currentTarget instanceof SVGElement) event.currentTarget.focus();
    if (!afterDrag) this.openProperties();
  }

  private blurActiveField(): void {
    const ae = document.activeElement as HTMLElement | null;
    if (!ae) return;
    const tag = ae.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || ae.isContentEditable) {
      ae.blur();
    }
  }

  protected onCanvasClick(): void {
    this.contextMenu.set(null);
    if (this.drawingEdge()) {
      this.drawingEdge.set(null);
      this.connectHoverNodeId.set(null);
      return;
    }
    this.selectedNodeId.set(null);
    this.selectedEdgeId.set(null);
    this.selectedNodeIds.set([]);
  }

  protected routeOwner(): CanvasNode | undefined {
    const edge = this.selectedEdge();
    return this.nodes().find(
      (n) => (n.id === edge?.fromNodeId || n.id === edge?.toNodeId) && isRoutingGate(n.type),
    );
  }
  protected openSelectedRoute(): void {
    const owner = this.routeOwner();
    if (owner) {
      this.selectNode(owner.id);
      return;
    }
    const edge = this.selectedEdge();
    if (edge) {
      this.selectNode(edge.fromNodeId);
      this.openPropertySection('actions');
    }
  }
  protected onEdgeClick(event: Event, edgeId: string): void {
    event.stopPropagation();
    this.contextMenu.set(null);
    this.selectedEdgeId.set(edgeId);
    this.selectedNodeId.set(null);
    this.selectedNodeIds.set([]);
    const edge = this.edges().find((e) => e.id === edgeId);
    if (edge) this.patchEdgeForm(edge);
    this.blurActiveField();
    if (event.currentTarget instanceof SVGElement) event.currentTarget.focus();
    this.openProperties();
  }

  protected onNodeContextMenu(event: MouseEvent, nodeId: string): void {
    event.preventDefault();
    event.stopPropagation();
    // Cancel connection drag so the menu (incl. Delete) is usable
    this.drawingEdge.set(null);
    this.connectHoverNodeId.set(null);
    this.blurActiveField();
    if (!this.selectedNodeIds().includes(nodeId)) {
      this.selectedNodeIds.set([nodeId]);
      this.selectedNodeId.set(nodeId);
      const node = this.nodes().find((n) => n.id === nodeId);
      if (node) this.patchPropsFromNode(node);
    } else {
      this.selectedNodeId.set(nodeId);
    }
    this.selectedEdgeId.set(null);
    this.contextMenu.set({ x: event.clientX, y: event.clientY, nodeId });
  }

  protected onEdgeContextMenu(event: MouseEvent, edgeId: string): void {
    event.preventDefault();
    event.stopPropagation();
    this.contextMenu.set({ x: event.clientX, y: event.clientY, edgeId });
  }

  protected onCanvasContextMenu(event: MouseEvent): void {
    event.preventDefault();
    const svg = this.canvasSvgRef?.nativeElement;
    let canvasX = 0;
    let canvasY = 0;
    if (svg) {
      const rect = svg.getBoundingClientRect();
      canvasX = (event.clientX - rect.left - this.panX()) / this.zoom();
      canvasY = (event.clientY - rect.top - this.panY()) / this.zoom();
    }
    this.contextMenu.set({ x: event.clientX, y: event.clientY, canvasX, canvasY });
  }

  protected closeContextMenu(): void {
    this.contextMenu.set(null);
  }

  protected contextNodeCanConnect(): boolean {
    const id = this.contextMenu()?.nodeId;
    if (!id) return false;
    const n = this.nodes().find((x) => x.id === id);
    return !!n && this.canHaveEdge(n.type);
  }

  // ── Node dragging ─────────────────────────────────────────────────────────

  protected onNodeMouseDown(event: MouseEvent, nodeId: string): void {
    if (this.isReadonly()) return;
    if (event.button !== 0) return;
    // Port / connect-handle owns the event — do not start a node drag
    const t = event.target as Element | null;
    if (t?.classList?.contains('port-hit') || t?.closest?.('.port-hit')) return;
    if (this.drawingEdge()) return;
    event.stopPropagation();
    this.nodeDragMoved = false;
    const ns = this.nodes();
    const node = ns.find((n) => n.id === nodeId);
    if (!node) return;

    // Determine which nodes to drag: if this node is in the multi-select set, drag all; else drag only this one
    const dragIds = this.selectedNodeIds().includes(nodeId) ? this.selectedNodeIds() : [nodeId];

    const origPositions: Record<string, { x: number; y: number }> = {};
    for (const id of dragIds) {
      const n = ns.find((x) => x.id === id);
      if (n) origPositions[id] = { x: n.x, y: n.y };
    }
    this.dragging = { nodeId, startX: event.clientX, startY: event.clientY, origPositions };
  }

  @HostListener('document:mousemove', ['$event'])
  onMouseMove(event: MouseEvent): void {
    if (this.drawerResizing) {
      const dy = event.clientY - this.drawerResizeStartY;
      const newH = Math.min(
        this.MAX_DRAWER_H,
        Math.max(this.MIN_DRAWER_H, this.drawerResizeStartH - dy),
      );
      this.drawerHeight.set(newH);
      return;
    }
    // Live connection wire (must track outside SVG so the line never stalls)
    if (this.drawingEdge()) {
      this.updateDrawingEdge(event);
      return;
    }
    if (this.dragging) {
      const dx = (event.clientX - this.dragging.startX) / this.zoom();
      const dy = (event.clientY - this.dragging.startY) / this.zoom();
      if (Math.abs(dx) + Math.abs(dy) > 3) this.nodeDragMoved = true;
      const orig = this.dragging.origPositions;
      this.nodes.update((ns) =>
        ns.map((n) => {
          const o = orig[n.id];
          return o ? { ...n, x: o.x + dx, y: o.y + dy } : n;
        }),
      );
      this.autoScrollWhileDragging(event);
      return;
    }
    if (this.marqueeStartPos) {
      const svg = this.canvasSvgRef?.nativeElement;
      if (!svg) return;
      const rect = svg.getBoundingClientRect();
      const cx = (event.clientX - rect.left - this.panX()) / this.zoom();
      const cy = (event.clientY - rect.top - this.panY()) / this.zoom();
      const sx = this.marqueeStartPos.canvasX;
      const sy = this.marqueeStartPos.canvasY;
      this.marquee.set({
        x: Math.min(sx, cx),
        y: Math.min(sy, cy),
        w: Math.abs(cx - sx),
        h: Math.abs(cy - sy),
      });
      return;
    }
    if (this.panning) {
      const dx = event.clientX - this.panning.startX;
      const dy = event.clientY - this.panning.startY;
      this.panX.set(this.panning.origPanX + dx);
      this.panY.set(this.panning.origPanY + dy);
    }
  }

  @HostListener('document:mouseup', ['$event'])
  onMouseUp(event: MouseEvent): void {
    if (this.drawerResizing) {
      this.drawerResizing = false;
      return;
    }
    if (this.drawingEdge()) {
      const targetId = this.hitTestNodeId(event.clientX, event.clientY);
      if (targetId && targetId !== this.drawingEdge()!.fromNodeId) {
        this.finishEdge(targetId);
      } else {
        this.drawingEdge.set(null);
        this.connectHoverNodeId.set(null);
      }
      return;
    }
    if (this.dragging) {
      this.dragging = null;
      this.markUnsaved();
    }
    if (this.panning) {
      this.panning = null;
    }
    if (this.marqueeStartPos) {
      const m = this.marquee();
      if (m && (m.w > 4 || m.h > 4)) {
        const ids = this.nodes()
          .filter((n) => this.nodeInMarquee(n, m))
          .map((n) => n.id);
        this.selectedNodeIds.set(ids);
        if (ids.length === 1) {
          this.selectedNodeId.set(ids[0]);
          const nd = this.nodes().find((n) => n.id === ids[0]);
          if (nd) this.patchPropsFromNode(nd);
        } else if (ids.length > 1) {
          this.selectedNodeId.set(ids[0]);
        } else {
          this.selectedNodeId.set(null);
        }
        this.selectedEdgeId.set(null);
      }
      this.marqueeStartPos = null;
      this.marquee.set(null);
    }
  }

  private nodeInMarquee(n: CanvasNode, m: { x: number; y: number; w: number; h: number }): boolean {
    const nx = this.isGateway(n.type) ? n.x - GATEWAY_R : n.x;
    const ny = this.isGateway(n.type) ? n.y - GATEWAY_R : n.y;
    const nw = this.isGateway(n.type) ? GATEWAY_R * 2 : this.nodeWidth(n);
    const nh = this.isGateway(n.type) ? GATEWAY_R * 2 : this.nodeHeight(n);
    return nx < m.x + m.w && nx + nw > m.x && ny < m.y + m.h && ny + nh > m.y;
  }

  // ── Canvas pan ────────────────────────────────────────────────────────────

  protected onCanvasMouseDown(event: MouseEvent): void {
    const onSvgRoot =
      (event.target as SVGElement).tagName === 'svg' ||
      ((event.target as SVGElement).closest('.node') === null &&
        (event.target as SVGElement).tagName !== 'circle' &&
        (event.target as SVGElement).tagName !== 'rect' &&
        (event.target as SVGElement).tagName !== 'polygon' &&
        (event.target as SVGElement).tagName !== 'path' &&
        !(event.target as SVGElement).classList?.contains('edge-group'));

    if (event.button === 1) {
      // Middle mouse always pans
      this.panning = {
        startX: event.clientX,
        startY: event.clientY,
        origPanX: this.panX(),
        origPanY: this.panY(),
      };
      return;
    }
    if (event.button === 0 && !this.drawingEdge()) {
      if (this.activeTool() === 'pan' || event.altKey) {
        this.panning = {
          startX: event.clientX,
          startY: event.clientY,
          origPanX: this.panX(),
          origPanY: this.panY(),
        };
      } else {
        // Select mode: start marquee on empty canvas area
        if (onSvgRoot) {
          const svg = this.canvasSvgRef?.nativeElement;
          if (!svg) return;
          const rect = svg.getBoundingClientRect();
          const cx = (event.clientX - rect.left - this.panX()) / this.zoom();
          const cy = (event.clientY - rect.top - this.panY()) / this.zoom();
          this.marqueeStartPos = {
            clientX: event.clientX,
            clientY: event.clientY,
            canvasX: cx,
            canvasY: cy,
          };
        }
      }
    }
  }

  // ── Zoom ──────────────────────────────────────────────────────────────────

  protected onWheel(event: WheelEvent): void {
    if (!(event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    const factor = event.deltaY < 0 ? 1.1 : 0.9;
    const svg = this.canvasSvgRef?.nativeElement;
    if (svg) {
      const rect = svg.getBoundingClientRect();
      const mx = event.clientX - rect.left;
      const my = event.clientY - rect.top;
      const oldZoom = this.zoom();
      const newZoom = Math.min(2, Math.max(0.25, oldZoom * factor));
      this.zoom.set(newZoom);
      this.panX.update((px) => mx - (mx - px) * (newZoom / oldZoom));
      this.panY.update((py) => my - (my - py) * (newZoom / oldZoom));
    } else {
      this.zoom.update((z) => Math.min(2, Math.max(0.25, z * factor)));
    }
  }

  protected zoomIn(): void {
    this.zoom.update((z) => Math.min(2, z * 1.2));
  }
  protected zoomOut(): void {
    this.zoom.update((z) => Math.max(0.25, z * 0.8));
  }
  protected resetView(): void {
    this.panX.set(0);
    this.panY.set(0);
    this.zoom.set(1);
  }

  protected fitScreen(): void {
    const ns = this.nodes();
    if (ns.length === 0) {
      this.resetView();
      return;
    }
    const scroller = this.canvasScrollRef?.nativeElement;
    const viewW = scroller?.clientWidth || this.canvasSvgRef?.nativeElement.clientWidth || 800;
    const viewH = scroller?.clientHeight || this.canvasSvgRef?.nativeElement.clientHeight || 600;
    const padding = 60;
    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity;
    for (const n of ns) {
      if (this.isGateway(n.type)) {
        minX = Math.min(minX, n.x - GATEWAY_R);
        minY = Math.min(minY, n.y - GATEWAY_R);
        maxX = Math.max(maxX, n.x + GATEWAY_R);
        maxY = Math.max(maxY, n.y + GATEWAY_R);
      } else if (n.type === 'Start' || n.type === 'End') {
        minX = Math.min(minX, n.x - 24);
        minY = Math.min(minY, n.y - 24);
        maxX = Math.max(maxX, n.x + 24);
        maxY = Math.max(maxY, n.y + 24);
      } else {
        minX = Math.min(minX, n.x);
        minY = Math.min(minY, n.y);
        maxX = Math.max(maxX, n.x + this.nodeWidth(n));
        maxY = Math.max(maxY, n.y + this.nodeHeight(n));
      }
    }
    const contentW = maxX - minX + padding * 2;
    const contentH = maxY - minY + padding * 2;
    const newZoom = Math.max(0.4, Math.min(1, Math.min(viewW / contentW, viewH / contentH)));
    this.zoom.set(newZoom);
    this.panX.set(0);
    this.panY.set(0);
    queueMicrotask(() => {
      if (!scroller) return;
      scroller.scrollLeft = Math.max(0, minX * newZoom - padding);
      scroller.scrollTop = Math.max(0, minY * newZoom - padding);
    });
  }

  // ── Keyboard / clipboard ──────────────────────────────────────────────────

  protected duplicateSelected(): void {
    if (this.isReadonly()) return;
    const nodeId = this.selectedNodeId();
    if (!nodeId) return;
    const node = this.nodes().find((n) => n.id === nodeId);
    if (!node) return;
    this.pushUndo();
    const newNode: CanvasNode = {
      ...structuredClone(node),
      id: crypto.randomUUID(),
      nodeKey: `${node.type.toLowerCase()}_${Date.now()}`,
      x: node.x + 40,
      y: node.y + 40,
    };
    this.nodes.update((ns) => [...ns, newNode]);
    this.selectedNodeId.set(newNode.id);
    this.patchPropsFromNode(newNode);
    this.markUnsaved();
  }

  protected copySelected(): void {
    const nodeId = this.selectedNodeId();
    if (!nodeId) return;
    const node = this.nodes().find((n) => n.id === nodeId);
    if (node) this.clipboard.set(structuredClone(node));
  }

  protected pasteClipboard(): void {
    const cb = this.clipboard();
    if (this.isReadonly() || !cb) return;
    this.pushUndo();
    const newNode: CanvasNode = {
      ...structuredClone(cb),
      id: crypto.randomUUID(),
      nodeKey: `${cb.type.toLowerCase()}_${Date.now()}`,
      x: cb.x + 60,
      y: cb.y + 60,
    };
    this.nodes.update((ns) => [...ns, newNode]);
    this.selectedNodeId.set(newNode.id);
    this.patchPropsFromNode(newNode);
    this.markUnsaved();
  }

  // ── Edge drawing ─────────────────────────────────────────────────────────

  protected portOutPos(n: CanvasNode): { x: number; y: number } {
    if (this.isGateway(n.type)) return { x: n.x + GATEWAY_R + 10, y: n.y };
    if (n.type === 'Start' || n.type === 'End') return { x: n.x + 28, y: n.y };
    return { x: n.x + this.nodeWidth(n) + 10, y: n.y + this.nodeHeight(n) / 2 };
  }

  protected portInPos(n: CanvasNode): { x: number; y: number } {
    if (this.isGateway(n.type)) return { x: n.x - GATEWAY_R - 10, y: n.y };
    if (n.type === 'Start' || n.type === 'End') return { x: n.x - 28, y: n.y };
    return { x: n.x - 10, y: n.y + this.nodeHeight(n) / 2 };
  }

  protected startEdge(event: MouseEvent, fromNodeId: string, outcomeKey?: string): void {
    event.preventDefault();
    event.stopPropagation();
    if (this.isReadonly() || event.button !== 0) return;
    const node = this.nodes().find((n) => n.id === fromNodeId);
    if (!node || !this.canHaveEdge(node.type)) return;
    this.dragging = null;
    this.panning = null;
    this.marqueeStartPos = null;
    this.marquee.set(null);
    const port = outcomeKey
      ? this.decisionOutcomePorts(node).find((p) => p.key === outcomeKey)
      : undefined;
    const p = port ?? this.portOutPos(node);
    this.connectHoverNodeId.set(null);
    this.drawingEdge.set({ fromNodeId, x1: p.x, y1: p.y, x2: p.x, y2: p.y, outcomeKey });
  }

  protected decisionOutcomePorts(
    n: CanvasNode,
  ): { key: string; label: string; x: number; y: number }[] {
    if (n.type !== 'ExclusiveGateway') return [];
    const outcomes = this.incomingUserTask(n.id)?.outcomes.filter((o) => !!o.key) ?? [];
    if (outcomes.length === 0) return [];
    const spread = 22;
    return outcomes.map((o, i) => ({
      key: o.key,
      label: (o.label || o.key).slice(0, 14),
      x: n.x + GATEWAY_R + 14,
      y: n.y + (i - (outcomes.length - 1) / 2) * spread,
    }));
  }

  protected beginOutcomeConnect(gatewayId: string, outcomeKey: string): void {
    if (this.isReadonly()) return;
    const node = this.nodes().find((n) => n.id === gatewayId);
    if (!node) return;
    const port = this.decisionOutcomePorts(node).find((p) => p.key === outcomeKey);
    const p = port ?? this.portOutPos(node);
    this.contextMenu.set(null);
    this.quickAddSourceId.set(null);
    this.drawingEdge.set({
      fromNodeId: gatewayId,
      x1: p.x,
      y1: p.y,
      x2: p.x + 48,
      y2: p.y,
      outcomeKey,
    });
  }

  protected onCanvasMouseMove(event: MouseEvent): void {
    // Kept for hover affordance when not using document listener path
    if (this.drawingEdge()) this.updateDrawingEdge(event);
  }

  private updateDrawingEdge(event: MouseEvent): void {
    const de = this.drawingEdge();
    if (!de) return;
    const svg = this.canvasSvgRef?.nativeElement;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const x = (event.clientX - rect.left - this.panX()) / this.zoom();
    const y = (event.clientY - rect.top - this.panY()) / this.zoom();
    this.drawingEdge.set({ ...de, x2: x, y2: y });
    const hit = this.hitTestNodeId(event.clientX, event.clientY);
    this.connectHoverNodeId.set(hit && hit !== de.fromNodeId ? hit : null);
  }

  /** Screen-space hit test against node bounds (includes padding for easier drops). */
  private hitTestNodeId(clientX: number, clientY: number): string | null {
    const svg = this.canvasSvgRef?.nativeElement;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    const x = (clientX - rect.left - this.panX()) / this.zoom();
    const y = (clientY - rect.top - this.panY()) / this.zoom();
    const pad = 12;
    // Prefer topmost / last-drawn node
    const ns = this.nodes();
    for (let i = ns.length - 1; i >= 0; i--) {
      const n = ns[i];
      if (this.isGateway(n.type)) {
        const dx = Math.abs(x - n.x);
        const dy = Math.abs(y - n.y);
        if (dx + dy <= GATEWAY_R + pad) return n.id;
      } else if (n.type === 'Start' || n.type === 'End') {
        const dx = x - n.x;
        const dy = y - n.y;
        if (dx * dx + dy * dy <= (26 + pad) * (26 + pad)) return n.id;
      } else if (
        x >= n.x - pad &&
        x <= n.x + this.nodeWidth(n) + pad &&
        y >= n.y - pad &&
        y <= n.y + this.nodeHeight(n) + pad
      ) {
        return n.id;
      }
    }
    return null;
  }

  private finishEdge(toNodeId: string): void {
    const de = this.drawingEdge();
    if (!de || de.fromNodeId === toNodeId) {
      this.drawingEdge.set(null);
      this.connectHoverNodeId.set(null);
      return;
    }
    if (this.routingV4()) {
      this.pushUndo();
      this.connectRoutingNodes(de.fromNodeId, toNodeId);
      this.drawingEdge.set(null);
      this.connectHoverNodeId.set(null);
      return;
    }
    const exists = this.edges().some(
      (e) => e.fromNodeId === de.fromNodeId && e.toNodeId === toNodeId,
    );
    if (exists) {
      this.drawingEdge.set(null);
      this.connectHoverNodeId.set(null);
      return;
    }
    this.pushUndo();
    const key = `transition_${Date.now()}`;
    const outcomeKey = de.outcomeKey ?? '';
    const outcome = outcomeKey
      ? this.incomingUserTask(de.fromNodeId)?.outcomes.find((o) => o.key === outcomeKey)
      : undefined;
    const fromNode = this.nodes().find((n) => n.id === de.fromNodeId);
    const existingFrom = this.edges().filter((e) => e.fromNodeId === de.fromNodeId);
    const shouldDefault =
      !!fromNode &&
      this.isGateway(fromNode.type) &&
      existingFrom.every((e) => !e.isDefault) &&
      (outcome?.isDefault || existingFrom.length === 0);
    const edge: CanvasEdge = {
      id: crypto.randomUUID(),
      fromNodeId: de.fromNodeId,
      toNodeId,
      transitionKey: key,
      labelEn: outcome?.label ?? '',
      labelAr: outcome?.labelAr ?? '',
      descriptionEn: '',
      outcomeKey,
      conditionExpression: outcomeKey ? `OutcomeKey == '${outcomeKey}'` : '',
      isDefault: shouldDefault || (outcome?.isDefault ?? false),
      priority: existingFrom.length,
    };
    this.edges.update((es) => [...es, edge]);
    this.drawingEdge.set(null);
    this.connectHoverNodeId.set(null);
    this.markUnsaved();
  }

  // ── Node deletion ─────────────────────────────────────────────────────────

  protected requestDeleteNode(event: MouseEvent, node: CanvasNode): void {
    event.stopPropagation();
    event.preventDefault();
    if (this.isReadonly()) return;
    // Cancel any in-progress connection so the confirm dialog can be used
    this.drawingEdge.set(null);
    this.connectHoverNodeId.set(null);
    this.quickAddSourceId.set(null);
    this.contextMenu.set(null);
    this.selectedNodeId.set(node.id);
    this.selectedNodeIds.set([node.id]);
    this.selectedEdgeId.set(null);
    this.deleteIds.set([node.id]);
    this.deleteTarget.set(node);
  }

  protected cancelDelete(): void {
    this.deleteTarget.set(null);
  }

  protected confirmDeleteNode(): void {
    if (!this.deleteTarget() || this.isReadonly() || this.deleteImpact().editorOpen) return;
    this.removeNodes(this.deleteIds());
    this.deleteTarget.set(null);
    if (this.guided()) this.focusGuideHeading();
  }

  private removeNodes(ids: string[]): void {
    this.pushUndo();
    const removedEdges = this.edges().filter(
      (e) => ids.includes(e.fromNodeId) || ids.includes(e.toNodeId),
    );
    const keys = this.nodes()
      .filter((n) => ids.includes(n.id) && n.type === 'MainActivity')
      .map((n) => n.nodeKey);
    const settings = this.workspace();
    if (settings?.businessStatusRules) {
      let rules = settings.businessStatusRules as WorkspaceSettings['businessStatusRules'];
      for (const n of this.nodes().filter((n) => ids.includes(n.id)))
        rules = updateStatusRule(rules, 'joins', n.nodeKey, undefined);
      for (const edge of removedEdges)
        rules = updateStatusRule(rules, 'transitions', edge.transitionKey, undefined);
      this.workspace.set({ ...settings, businessStatusRules: rules });
    }
    this.nodes.update((ns) => ns.filter((n) => !ids.includes(n.id)));
    for (const edge of removedEdges) this.removeEdgeRouting(edge);
    this.edges.update((es) =>
      es.filter((e) => !ids.includes(e.fromNodeId) && !ids.includes(e.toNodeId)),
    );
    this.removeDeletedTaskTypeLayouts(keys);
    if (ids.includes(this.selectedNodeId() || '')) this.selectedNodeId.set(null);
    this.selectedNodeIds.update((selected) => selected.filter((id) => !ids.includes(id)));
    this.selectedEdgeId.set(null);
    this.markUnsaved();
  }

  /** Task Type removal always previews the impact, including keyboard and cut actions. */
  protected deleteSelectedNow(): void {
    if (this.isReadonly()) return;
    this.drawingEdge.set(null);
    this.connectHoverNodeId.set(null);
    this.contextMenu.set(null);

    const multiIds = this.selectedNodeIds();
    if (multiIds.length > 1) {
      this.deleteSelectedMulti();
      return;
    }

    const edgeId = this.selectedEdgeId();
    if (edgeId && !this.selectedNodeId()) {
      this.deleteEdge(edgeId);
      return;
    }

    const sel = this.selectedNodeId() ?? (multiIds.length === 1 ? multiIds[0] : null);
    if (!sel) return;
    const node = this.nodes().find((n) => n.id === sel);
    if (!node) return;
    if (node.type === 'MainActivity') this.requestDeleteNode(new MouseEvent('click'), node);
    else this.removeNodes([node.id]);
  }

  // ── Edge deletion ─────────────────────────────────────────────────────────

  protected deleteEdge(edgeId: string): void {
    if (this.isReadonly()) return;
    this.pushUndo();
    const edge = this.edges().find((e) => e.id === edgeId);
    if (edge) {
      this.removeEdgeRouting(edge);
      const settings = this.workspace();
      if (settings?.businessStatusRules)
        this.workspace.set({
          ...settings,
          businessStatusRules: updateStatusRule(
            settings.businessStatusRules,
            'transitions',
            edge.transitionKey,
            undefined,
          ),
        });
    }
    this.edges.update((es) => es.filter((e) => e.id !== edgeId));
    if (this.selectedEdgeId() === edgeId) this.selectedEdgeId.set(null);
    this.markUnsaved();
  }

  private removeEdgeRouting(edge: CanvasEdge): void {
    if (this.routingV4())
      this.nodes.update((nodes) =>
        nodes.map((node) => {
          if (
            node.id === edge.toNodeId &&
            edge.automaticConditionSource?.conditionNodeKey === node.nodeKey
          )
            return { ...node, automaticConditionSourceSuppressed: true };
          if (node.id !== edge.fromNodeId || !isRoutingGate(node.type)) return node;
          const config = this.parseConfig(node.configurationJson || '{}');
          const routing = config['routing'] as RoutingConfiguration | undefined;
          if (!routing) return node;
          routing.routes = routing.routes.filter((r) => r.transitionKey !== edge.transitionKey);
          if (routing.fallbackTransitionKey === edge.transitionKey)
            routing.fallbackTransitionKey = null;
          if (routing.failureTransitionKey === edge.transitionKey)
            routing.failureTransitionKey = null;
          return { ...node, configurationJson: JSON.stringify(config) };
        }),
      );
  }

  // ── Multi-select operations ───────────────────────────────────────────────

  protected selectAll(): void {
    const ids = this.nodes().map((n) => n.id);
    this.selectedNodeIds.set(ids);
    if (ids.length > 0) this.selectedNodeId.set(ids[0]);
    this.selectedEdgeId.set(null);
  }

  protected cutSelected(): void {
    this.copySelected();
    if (!this.selectedNodeId() && this.selectedNodeIds().length === 0) return;
    this.deleteSelectedNow();
  }

  protected deleteSelectedMulti(): void {
    if (this.isReadonly()) return;
    const ids = this.selectedNodeIds();
    if (ids.length === 0) return;
    const task = this.nodes().find((n) => ids.includes(n.id) && n.type === 'MainActivity');
    if (task) {
      this.deleteIds.set([...ids]);
      this.deleteTarget.set(task);
      return;
    }
    this.removeNodes(ids);
  }

  // ── Alignment ─────────────────────────────────────────────────────────────

  protected alignNodes(axis: 'left' | 'right' | 'top' | 'bottom' | 'centerH' | 'centerV'): void {
    if (this.isReadonly()) return;
    const ids = this.selectedNodeIds();
    if (ids.length < 2) return;
    const ns = this.nodes().filter((n) => ids.includes(n.id));
    this.pushUndo();
    let ref = 0;
    switch (axis) {
      case 'left':
        ref = Math.min(...ns.map((n) => n.x));
        break;
      case 'right':
        ref = Math.max(...ns.map((n) => n.x + (this.isGateway(n.type) ? 0 : NODE_W)));
        break;
      case 'top':
        ref = Math.min(...ns.map((n) => n.y));
        break;
      case 'bottom':
        ref = Math.max(...ns.map((n) => n.y + (this.isGateway(n.type) ? 0 : NODE_H)));
        break;
      case 'centerH':
        ref =
          ns.reduce((s, n) => s + n.y + (this.isGateway(n.type) ? 0 : NODE_H / 2), 0) / ns.length;
        break;
      case 'centerV':
        ref =
          ns.reduce((s, n) => s + n.x + (this.isGateway(n.type) ? 0 : NODE_W / 2), 0) / ns.length;
        break;
    }
    this.nodes.update((all) =>
      all.map((n) => {
        if (!ids.includes(n.id)) return n;
        const gw = this.isGateway(n.type);
        switch (axis) {
          case 'left':
            return { ...n, x: ref };
          case 'right':
            return { ...n, x: ref - (gw ? 0 : NODE_W) };
          case 'top':
            return { ...n, y: ref };
          case 'bottom':
            return { ...n, y: ref - (gw ? 0 : NODE_H) };
          case 'centerH':
            return { ...n, y: ref - (gw ? 0 : NODE_H / 2) };
          case 'centerV':
            return { ...n, x: ref - (gw ? 0 : NODE_W / 2) };
          default:
            return n;
        }
      }),
    );
    this.markUnsaved();
  }

  protected distributeNodes(dir: 'horizontal' | 'vertical'): void {
    if (this.isReadonly()) return;
    const ids = this.selectedNodeIds();
    if (ids.length < 3) return;
    const ns = this.nodes().filter((n) => ids.includes(n.id));
    this.pushUndo();
    if (dir === 'horizontal') {
      const sorted = [...ns].sort((a, b) => a.x - b.x);
      const minX = sorted[0].x;
      const lastN = sorted[sorted.length - 1];
      const maxX = lastN.x + (this.isGateway(lastN.type) ? 0 : NODE_W);
      const gap = (maxX - minX) / (sorted.length - 1);
      const posMap: Record<string, number> = {};
      sorted.forEach((n, i) => {
        posMap[n.id] = minX + i * gap;
      });
      this.nodes.update((all) =>
        all.map((n) => (posMap[n.id] !== undefined ? { ...n, x: posMap[n.id] } : n)),
      );
    } else {
      const sorted = [...ns].sort((a, b) => a.y - b.y);
      const minY = sorted[0].y;
      const lastN = sorted[sorted.length - 1];
      const maxY = lastN.y + (this.isGateway(lastN.type) ? 0 : NODE_H);
      const gap = (maxY - minY) / (sorted.length - 1);
      const posMap: Record<string, number> = {};
      sorted.forEach((n, i) => {
        posMap[n.id] = minY + i * gap;
      });
      this.nodes.update((all) =>
        all.map((n) => (posMap[n.id] !== undefined ? { ...n, y: posMap[n.id] } : n)),
      );
    }
    this.markUnsaved();
  }

  // ── Auto-layout ───────────────────────────────────────────────────────────

  protected autoLayout(): void {
    const ns = this.nodes();
    if (ns.length === 0) return;
    if (!this.isReadonly()) this.pushUndo();
    const posMap = layoutWorkflowGraph(
      ns.map((n) => ({ ...n, width: this.nodeWidth(n), height: this.nodeHeight(n) })),
      this.edges(),
    );
    this.nodes.update((all) => all.map((n) => (posMap[n.id] ? { ...n, ...posMap[n.id] } : n)));
    this.resetView();
    const scroller = this.canvasScrollRef?.nativeElement;
    if (scroller) {
      scroller.scrollLeft = 0;
      scroller.scrollTop = 0;
    }
    if (!this.isReadonly()) this.markUnsaved();
  }

  private autoScrollWhileDragging(event: MouseEvent): void {
    const scroller = this.canvasScrollRef?.nativeElement;
    if (!scroller) return;
    const rect = scroller.getBoundingClientRect();
    const edge = 48;
    const step = 28;
    if (event.clientY > rect.bottom - edge) scroller.scrollTop += step;
    else if (event.clientY < rect.top + edge) scroller.scrollTop -= step;
    if (event.clientX > rect.right - edge) scroller.scrollLeft += step;
    else if (event.clientX < rect.left + edge) scroller.scrollLeft -= step;
  }

  // ── Center on node ────────────────────────────────────────────────────────

  protected centerOnNode(nodeId: string): void {
    const node = this.nodes().find((n) => n.id === nodeId);
    if (!node) return;
    const svg = this.canvasSvgRef?.nativeElement;
    if (!svg) return;
    const viewW = svg.clientWidth || 800;
    const viewH = svg.clientHeight || 600;
    const z = this.zoom();
    const cx = this.isGateway(node.type) ? node.x : node.x + this.nodeWidth(node) / 2;
    const cy = this.isGateway(node.type) ? node.y : node.y + this.nodeHeight(node) / 2;
    this.panX.set(viewW / 2 - cx * z);
    this.panY.set(viewH / 2 - cy * z);
  }

  // ── Context menu actions ──────────────────────────────────────────────────

  protected executeContextAction(action: string, nodeId?: string, edgeId?: string): void {
    const menu = this.contextMenu();
    this.contextMenu.set(null);
    switch (action) {
      case 'copy':
        this.copySelected();
        break;
      case 'cut':
        this.cutSelected();
        break;
      case 'paste':
        this.pasteClipboardAt(menu?.canvasX, menu?.canvasY);
        break;
      case 'duplicate':
        this.duplicateSelected();
        break;
      case 'delete-multi':
        this.deleteSelectedMulti();
        break;
      case 'delete':
        if (nodeId) {
          const nd = this.nodes().find((n) => n.id === nodeId);
          if (nd) this.requestDeleteNode(new MouseEvent('click'), nd);
        } else if (edgeId) this.deleteEdge(edgeId);
        break;
      case 'auto-layout':
        this.autoLayout();
        break;
      case 'fit':
        this.fitScreen();
        break;
      case 'select-all':
        this.selectAll();
        break;
      case 'align-left':
        this.alignNodes('left');
        break;
      case 'align-right':
        this.alignNodes('right');
        break;
      case 'align-top':
        this.alignNodes('top');
        break;
      case 'align-bottom':
        this.alignNodes('bottom');
        break;
      case 'align-centerH':
        this.alignNodes('centerH');
        break;
      case 'align-centerV':
        this.alignNodes('centerV');
        break;
      case 'distribute-h':
        this.distributeNodes('horizontal');
        break;
      case 'distribute-v':
        this.distributeNodes('vertical');
        break;
      case 'connect-from':
        if (nodeId) this.beginConnectFromNode(nodeId);
        break;
      case 'add-next':
        if (nodeId) this.quickAddSourceId.set(nodeId);
        break;
      case 'properties':
        if (nodeId) {
          const node = this.nodes().find((n) => n.id === nodeId);
          if (node) {
            this.selectedNodeIds.set([nodeId]);
            this.selectedNodeId.set(nodeId);
            this.selectedEdgeId.set(null);
            this.patchPropsFromNode(node);
          }
        } else if (edgeId) {
          this.selectedEdgeId.set(edgeId);
          this.selectedNodeId.set(null);
          this.selectedNodeIds.set([]);
          const edge = this.edges().find((e) => e.id === edgeId);
          if (edge) this.patchEdgeForm(edge);
        }
        this.openProperties();
        break;
      case 'center-node':
        if (nodeId) this.centerOnNode(nodeId);
        break;
      case 'set-default-edge':
        if (edgeId) this.setEdgeDefault(edgeId);
        break;
      case 'add-start':
        if (!this.isReadonly()) this.addNode('Start', menu?.canvasX ?? 120, menu?.canvasY ?? 120);
        break;
      case 'add-user-task':
        if (!this.isReadonly())
          this.addNode(
            this.hierarchical() && this.workspace()?.kind === 'Main' ? 'MainActivity' : 'UserTask',
            menu?.canvasX ?? 200,
            menu?.canvasY ?? 120,
          );
        break;
      case 'add-event':
        if (!this.isReadonly())
          this.addNode('ServiceTask', menu?.canvasX ?? 200, menu?.canvasY ?? 120);
        break;
      case 'add-decision':
        if (!this.isReadonly())
          this.addNode('ExclusiveGateway', menu?.canvasX ?? 200, menu?.canvasY ?? 120);
        break;
      case 'add-end':
        if (!this.isReadonly()) this.addNode('End', menu?.canvasX ?? 280, menu?.canvasY ?? 120);
        break;
      case 'undo':
        this.undo();
        break;
      case 'redo':
        this.redo();
        break;
    }
  }

  /** Start a connection drag from a node (used by right-click). */
  protected beginConnectFromNode(nodeId: string): void {
    if (this.isReadonly()) return;
    const node = this.nodes().find((n) => n.id === nodeId);
    if (!node || !this.canHaveEdge(node.type)) return;
    this.dragging = null;
    this.selectedNodeIds.set([nodeId]);
    this.selectedNodeId.set(nodeId);
    this.selectedEdgeId.set(null);
    const p = this.portOutPos(node);
    this.connectHoverNodeId.set(null);
    this.drawingEdge.set({ fromNodeId: nodeId, x1: p.x, y1: p.y, x2: p.x + 40, y2: p.y });
  }

  protected setEdgeDefault(edgeId: string): void {
    if (this.isReadonly()) return;
    const edge = this.edges().find((e) => e.id === edgeId);
    if (!edge) return;
    this.pushUndo();
    this.edges.update((es) =>
      es.map((e) => (e.fromNodeId === edge.fromNodeId ? { ...e, isDefault: e.id === edgeId } : e)),
    );
    this.markUnsaved();
  }

  protected pasteClipboardAt(canvasX?: number, canvasY?: number): void {
    const cb = this.clipboard();
    if (this.isReadonly() || !cb) return;
    this.pushUndo();
    const x = canvasX != null ? canvasX : cb.x + 60;
    const y = canvasY != null ? canvasY : cb.y + 60;
    const newNode: CanvasNode = {
      ...structuredClone(cb),
      id: crypto.randomUUID(),
      nodeKey: `${cb.type.toLowerCase()}_${Date.now()}`,
      x,
      y,
    };
    this.nodes.update((ns) => [...ns, newNode]);
    this.selectedNodeId.set(newNode.id);
    this.selectedNodeIds.set([newNode.id]);
    this.patchPropsFromNode(newNode);
    this.markUnsaved();
  }

  // ── Keyboard shortcuts ────────────────────────────────────────────────────

  @HostListener('document:keydown', ['$event'])
  onKeyDown(event: KeyboardEvent): void {
    if (event.target && !this.ownsElement(event.target)) return;
    // The SLA editor and form preview are modal: Escape, Delete or undo pressed inside them must not act on the canvas behind.
    if (this.slaEditor() || this.formPreview() || this.activeChild() || this.deleteTarget()) return;
    const target = event.target as HTMLElement | null;
    const tag = target?.tagName ?? '';
    const inInput =
      tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || !!target?.isContentEditable;
    const ctrl = event.ctrlKey || event.metaKey;

    if (ctrl && event.key.toLowerCase() === 's') {
      event.preventDefault();
      void this.save();
      return;
    }

    // Properties is modal: keep canvas shortcuts suspended, including from a focused button.
    // Escape is closed by the dialog itself (or onOrphanedEscape); typing in fields keeps its native behaviour.
    if (this.inspectorVisible() || this.guided()) return;

    if (ctrl && event.key === '0') {
      event.preventDefault();
      this.fitScreen();
      return;
    }

    // Escape: cancel draw / menus first
    if (event.key === 'Escape') {
      if (
        this.drawingEdge() ||
        this.contextMenu() ||
        this.quickAddSourceId() ||
        this.deleteTarget()
      ) {
        event.preventDefault();
        this.drawingEdge.set(null);
        this.connectHoverNodeId.set(null);
        this.contextMenu.set(null);
        this.quickAddSourceId.set(null);
        this.deleteTarget.set(null);
        return;
      }
      if (this.isFullscreen()) {
        this.setFullscreen(false);
        return;
      }
      this.selectedNodeId.set(null);
      this.selectedEdgeId.set(null);
      this.selectedNodeIds.set([]);
      return;
    }

    // Delete key: remove selected control (works while connecting; still allow typing in inputs)
    if (!this.isReadonly() && event.key === 'Delete') {
      if (inInput) return; // keep text editing
      event.preventDefault();
      if (this.drawingEdge()) {
        this.drawingEdge.set(null);
        this.connectHoverNodeId.set(null);
      }
      this.deleteSelectedNow();
      return;
    }

    // Backspace: same as Delete only when not typing in a field
    if (!this.isReadonly() && event.key === 'Backspace' && !inInput) {
      event.preventDefault();
      if (this.drawingEdge()) {
        this.drawingEdge.set(null);
        this.connectHoverNodeId.set(null);
      }
      this.deleteSelectedNow();
      return;
    }

    if (inInput) return;
    if (ctrl && event.key === 'z') {
      event.preventDefault();
      if (!this.isReadonly()) this.undo();
      return;
    }
    if (ctrl && event.key === 'y') {
      event.preventDefault();
      if (!this.isReadonly()) this.redo();
      return;
    }
    if (ctrl && event.shiftKey && event.key === 'Z') {
      event.preventDefault();
      if (!this.isReadonly()) this.redo();
      return;
    }
    if (ctrl && event.key === 's') {
      event.preventDefault();
      this.save();
      return;
    }
    if (ctrl && event.key === 'c') {
      event.preventDefault();
      this.copySelected();
      return;
    }
    if (ctrl && event.key === 'v') {
      event.preventDefault();
      this.pasteClipboard();
      return;
    }
    if (ctrl && event.key === 'd') {
      event.preventDefault();
      this.duplicateSelected();
      return;
    }
    if (ctrl && event.key === 'a') {
      event.preventDefault();
      this.selectAll();
      return;
    }
    if (ctrl && event.key === 'x') {
      event.preventDefault();
      if (!this.isReadonly()) this.cutSelected();
      return;
    }
    if (event.key === 'F11') {
      event.preventDefault();
      this.toggleFullscreen();
      return;
    }
  }

  // ── Undo/redo ─────────────────────────────────────────────────────────────

  private pushUndo(): void {
    this.undoStack.push({
      nodes: structuredClone(this.nodes()),
      edges: structuredClone(this.edges()),
      variables: structuredClone(this.variables()),
      statusRules: this.workspace()?.businessStatusRules,
      taskLayouts: this.workspace()?.taskTypeMoreInfo,
    });
    this.redoStack = [];
    if (this.undoStack.length > 100) this.undoStack.shift();
  }

  protected undo(): void {
    const state = this.undoStack.pop();
    if (!state) return;
    this.redoStack.push({
      nodes: structuredClone(this.nodes()),
      edges: structuredClone(this.edges()),
      variables: structuredClone(this.variables()),
      statusRules: this.workspace()?.businessStatusRules,
      taskLayouts: this.workspace()?.taskTypeMoreInfo,
    });
    this.restoreTaskLayouts(state);
    this.nodes.set(state.nodes);
    this.edges.set(state.edges);
    this.variables.set(state.variables ?? []);
    this.refreshSelectedForms();
    this.markUnsaved();
  }

  protected redo(): void {
    const state = this.redoStack.pop();
    if (!state) return;
    this.undoStack.push({
      nodes: structuredClone(this.nodes()),
      edges: structuredClone(this.edges()),
      variables: structuredClone(this.variables()),
      statusRules: this.workspace()?.businessStatusRules,
      taskLayouts: this.workspace()?.taskTypeMoreInfo,
    });
    this.restoreTaskLayouts(state);
    this.nodes.set(state.nodes);
    this.edges.set(state.edges);
    this.variables.set(state.variables ?? []);
    this.refreshSelectedForms();
    this.markUnsaved();
  }

  private restoreTaskLayouts(state: DesignerHistory): void {
    const settings = this.workspace();
    if (!settings) return;
    const current = new Set(
      this.nodes()
        .filter((n) => n.type === 'MainActivity')
        .map((n) => n.nodeKey),
    );
    const restored = new Set(
      state.nodes.filter((n) => n.type === 'MainActivity').map((n) => n.nodeKey),
    );
    const layouts = { ...settings.taskTypeMoreInfo };
    for (const key of current) if (!restored.has(key)) delete layouts[key];
    for (const key of restored) {
      const saved = state.taskLayouts?.[key];
      if (!current.has(key) && saved) layouts[key] = saved;
    }
    this.workspace.set({
      ...settings,
      businessStatusRules: state.statusRules,
      ...(settings.taskTypeMoreInfo || Object.keys(layouts).length
        ? { taskTypeMoreInfo: layouts }
        : {}),
    });
  }

  // ── Node props form ───────────────────────────────────────────────────────

  protected applyProps(): void {
    if (this.isReadonly()) return;
    const nodeId = this.selectedNodeId();
    if (!nodeId) return;
    const node = this.nodes().find((n) => n.id === nodeId);
    if (!node) return;
    const v = this.propsForm.value;
    const configurationJson = this.buildConfigurationJson(node.type, v);
    if (
      node.name === (v.name ?? node.name) &&
      node.nameAr === (v.nameAr ?? '') &&
      node.actionKey === (v.actionKey ?? '') &&
      node.assignmentKey === (v.assignmentKey ?? '') &&
      node.assignmentGroupId === (v.assignmentGroupId ?? '') &&
      node.assignmentPurpose === (v.assignmentPurpose ?? '') &&
      node.configurationJson === configurationJson
    )
      return;
    this.pushUndo();
    this.nodes.update((ns) =>
      ns.map((n) =>
        n.id === nodeId
          ? {
              ...n,
              name: v.name ?? n.name,
              nameAr: v.nameAr ?? '',
              actionKey: v.actionKey ?? '',
              assignmentKey: v.assignmentKey ?? '',
              assignmentGroupId: v.assignmentGroupId ?? '',
              assignmentPurpose: v.assignmentPurpose ?? '',
              configurationJson,
            }
          : n,
      ),
    );
    this.markUnsaved();
  }

  protected applyIntegrationConfiguration(configurationJson: string): void {
    if (this.isReadonly()) return;
    const nodeId = this.selectedNodeId();
    this.pushUndo();
    this.nodes.update((nodes) =>
      nodes.map((n) =>
        n.id === nodeId
          ? {
              ...n,
              configurationJson,
              actionKey: n.type === 'ServiceTask' ? 'http.request' : n.actionKey,
            }
          : n,
      ),
    );
    const node = this.nodes().find((n) => n.id === nodeId);
    if (node) this.patchPropsFromNode(node);
    this.makeRoomForChildren();
    this.markUnsaved();
  }

  protected setJoinDecision(key: string, rule?: JoinStatusDecision) {
    const settings = this.workspace();
    if (!settings || this.isReadonly()) return;
    this.pushUndo();
    this.updateWorkspace({
      ...settings,
      businessStatusRules: updateStatusRule(settings.businessStatusRules, 'joins', key, rule),
    });
  }
  protected setTransitionStatus(key: string, level: keyof TransitionStatusEffect, code?: string) {
    const settings = this.workspace();
    if (!settings || this.isReadonly()) return;
    const effect = { ...settings.businessStatusRules?.transitions?.[key], [level]: code };
    this.pushUndo();
    this.updateWorkspace({
      ...settings,
      businessStatusRules: updateStatusRule(
        settings.businessStatusRules,
        'transitions',
        key,
        effect.activityStatusCode || effect.taskTypeStatusCode ? effect : undefined,
      ),
    });
  }
  protected inheritedActivity(destination: string) {
    const node = this.nodes().find((n) => n.id === destination);
    return node?.type === 'MainActivity'
      ? this.parseConfig(node.configurationJson || '{}')['activityStatusCode']
      : undefined;
  }
  protected updateNodeStatus(code: string | undefined, activityDefault = false): void {
    const node = this.selectedNode();
    if (this.isReadonly() || !node || (node.type !== 'MainActivity' && node.type !== 'UserTask'))
      return;
    const config = this.parseConfig(node.configurationJson ?? '{}');
    const key =
      activityDefault && node.type === 'MainActivity'
        ? 'activityStatusCode'
        : node.type === 'MainActivity'
          ? 'taskTypeStatusCode'
          : 'stepStatusCode';
    if (code) config[key] = code;
    else delete config[key];
    this.pushUndo();
    this.nodes.update((nodes) =>
      nodes.map((n) =>
        n.id === node.id ? { ...n, configurationJson: JSON.stringify(config) } : n,
      ),
    );
    this.markUnsaved();
  }

  protected updateActivityStatus(code: string | undefined): void {
    const settings = this.workspace();
    if (settings?.kind === 'Main') this.updateWorkspace({ ...settings, activityStatusCode: code });
  }

  protected applyTypedVariables(values: string): void {
    this.applyIntegrationConfiguration(
      JSON.stringify({
        ...this.parseConfig(this.selectedNode()?.configurationJson || '{}'),
        assignmentFormat: 'typed',
        setVariables: JSON.parse(values),
      }),
    );
  }

  // ── Edge props form ───────────────────────────────────────────────────────

  protected applyEdgeProps(): void {
    if (this.isReadonly()) return;
    const edgeId = this.selectedEdgeId();
    if (!edgeId) return;
    const v = this.edgeForm.value;
    const edge = this.selectedEdge();
    if (!edge || Object.entries(v).every(([key, value]) => edge[key as keyof CanvasEdge] === value))
      return;
    this.pushUndo();
    const settings = this.workspace();
    const rule = settings?.businessStatusRules?.transitions?.[edge.transitionKey];
    const renamed = v.transitionKey;
    if (
      settings &&
      rule &&
      renamed &&
      renamed !== edge.transitionKey &&
      !this.edges().some((e) => e.id !== edge.id && e.transitionKey === renamed)
    ) {
      const rest = updateStatusRule(
        settings.businessStatusRules,
        'transitions',
        edge.transitionKey,
        undefined,
      );
      this.workspace.set({
        ...settings,
        businessStatusRules: updateStatusRule(rest, 'transitions', renamed, rule),
      });
    }
    this.edges.update((es) =>
      es.map((e) =>
        e.id === edgeId
          ? {
              ...e,
              automaticConditionSource: undefined,
              transitionKey: v.transitionKey ?? e.transitionKey,
              labelEn: v.labelEn ?? e.labelEn,
              labelAr: v.labelAr ?? e.labelAr,
              descriptionEn: v.descriptionEn ?? e.descriptionEn,
              outcomeKey: v.outcomeKey ?? e.outcomeKey,
              conditionExpression: v.conditionExpression ?? e.conditionExpression,
              isDefault: v.isDefault ?? e.isDefault,
              priority: v.priority ?? e.priority,
            }
          : e,
      ),
    );
    this.markUnsaved();
  }

  protected incomingUserTask(nodeId: string): CanvasNode | null {
    const incoming = this.edges().find((e) => e.toNodeId === nodeId);
    if (!incoming) return null;
    const src = this.nodes().find((n) => n.id === incoming.fromNodeId) ?? null;
    return src?.type === 'UserTask' || src?.type === 'MainActivity' ? src : null;
  }

  protected outgoingEdgesOf(nodeId: string): CanvasEdge[] {
    return this.edges().filter((e) => e.fromNodeId === nodeId);
  }

  protected decisionSourceOutcomes(): CanvasOutcome[] {
    const edge = this.selectedEdge();
    if (edge) {
      const from = this.nodes().find((n) => n.id === edge.fromNodeId);
      if (from?.type === 'UserTask' || from?.type === 'MainActivity')
        return from.outcomes.filter((o) => !!o.key);
      if (from && this.isGateway(from.type)) {
        return this.incomingUserTask(from.id)?.outcomes.filter((o) => !!o.key) ?? [];
      }
      return [];
    }
    const node = this.selectedNode();
    if (node?.type === 'ExclusiveGateway') {
      return this.incomingUserTask(node.id)?.outcomes.filter((o) => !!o.key) ?? [];
    }
    return [];
  }

  protected edgeForOutcome(gatewayId: string, outcomeKey: string): CanvasEdge | undefined {
    const key = outcomeKey.toUpperCase();
    return this.outgoingEdgesOf(gatewayId).find(
      (e) =>
        e.outcomeKey.toUpperCase() === key ||
        e.conditionExpression.toUpperCase().includes(`'${key}'`),
    );
  }

  protected pickEdgeOutcome(key: string): void {
    const outcome = this.decisionSourceOutcomes().find((o) => o.key === key);
    this.edgeForm.patchValue({
      outcomeKey: key,
      labelEn: outcome?.label || key,
      labelAr: outcome?.labelAr || '',
      conditionExpression: key ? `OutcomeKey == '${key}'` : '',
      isDefault: outcome?.isDefault ?? false,
    });
  }

  protected selectOutgoingEdge(edgeId: string): void {
    this.selectedNodeId.set(null);
    this.selectedNodeIds.set([]);
    this.selectedEdgeId.set(edgeId);
    const edge = this.edges().find((e) => e.id === edgeId);
    if (edge) this.patchEdgeForm(edge);
  }

  // ── Outcomes CRUD ─────────────────────────────────────────────────────────

  protected addOutcome(nodeId: string): void {
    if (this.isReadonly()) return;
    this.pushUndo();
    const node = this.nodes().find((n) => n.id === nodeId);
    const outcome: CanvasOutcome = {
      id: crypto.randomUUID(),
      key: '',
      label: '',
      labelAr: '',
      description: '',
      descriptionAr: '',
      sortOrder: node?.outcomes.length ?? 0,
      isDefault: false,
      requiresComment: false,
      requiresAttachment: false,
      isActive: true,
      resultValue: '',
    };
    this.nodes.update((ns) =>
      ns.map((n) => (n.id === nodeId ? { ...n, outcomes: [...n.outcomes, outcome] } : n)),
    );
    this.markUnsaved();
  }

  protected addStandardOutcomes(nodeId: string): void {
    if (this.isReadonly()) return;
    this.pushUndo();
    const presets: Array<
      Pick<CanvasOutcome, 'key' | 'label' | 'labelAr' | 'resultValue' | 'isDefault'>
    > = [
      {
        key: 'APPROVE',
        label: 'Approve',
        labelAr: 'اعتماد',
        resultValue: 'APPROVED',
        isDefault: true,
      },
      { key: 'REJECT', label: 'Reject', labelAr: 'رفض', resultValue: 'REJECTED', isDefault: false },
      {
        key: REDIRECT_OUTCOME_KEY,
        label: 'Redirect',
        labelAr: 'إعادة توجيه',
        resultValue: REDIRECT_OUTCOME_KEY,
        isDefault: false,
      },
    ];
    this.nodes.update((ns) =>
      ns.map((n) => {
        if (n.id !== nodeId) return n;
        const existing = new Set(n.outcomes.map((o) => o.key.toUpperCase()));
        const extras: CanvasOutcome[] = [];
        presets.forEach((p, i) => {
          if (existing.has(p.key)) return;
          extras.push({
            id: crypto.randomUUID(),
            key: p.key,
            label: p.label,
            labelAr: p.labelAr,
            description: '',
            descriptionAr: '',
            sortOrder: n.outcomes.length + extras.length + i,
            isDefault: p.isDefault && !n.outcomes.some((o) => o.isDefault),
            requiresComment: p.key !== 'APPROVE',
            requiresAttachment: false,
            isActive: true,
            resultValue: p.resultValue,
          });
        });
        return extras.length ? { ...n, outcomes: [...n.outcomes, ...extras] } : n;
      }),
    );
    this.markUnsaved();
  }

  protected addRedirectOutcome(nodeId: string): void {
    if (this.isReadonly()) return;
    const node = this.nodes().find((n) => n.id === nodeId);
    if (node?.outcomes.some((o) => isRedirectOutcome(o.key, o.resultValue))) return;
    this.pushUndo();
    const outcome: CanvasOutcome = {
      id: crypto.randomUUID(),
      key: REDIRECT_OUTCOME_KEY,
      label: 'Redirect',
      labelAr: 'إعادة توجيه',
      description: 'Send this task to another department or group',
      descriptionAr: '',
      sortOrder: node?.outcomes.length ?? 0,
      isDefault: false,
      requiresComment: true,
      requiresAttachment: false,
      isActive: true,
      resultValue: REDIRECT_OUTCOME_KEY,
    };
    this.nodes.update((ns) =>
      ns.map((n) => (n.id === nodeId ? { ...n, outcomes: [...n.outcomes, outcome] } : n)),
    );
    this.markUnsaved();
  }

  protected removeOutcome(nodeId: string, outcomeId: string): void {
    if (this.isReadonly()) return;
    this.pushUndo();
    this.nodes.update((ns) =>
      ns.map((n) =>
        n.id === nodeId ? { ...n, outcomes: n.outcomes.filter((o) => o.id !== outcomeId) } : n,
      ),
    );
    this.markUnsaved();
  }

  protected updateOutcomeField(
    nodeId: string,
    outcomeId: string,
    field: keyof CanvasOutcome,
    value: unknown,
  ): void {
    if (this.isReadonly()) return;
    this.nodes.update((ns) =>
      ns.map((n) =>
        n.id === nodeId
          ? {
              ...n,
              outcomes: n.outcomes.map((o) => (o.id === outcomeId ? { ...o, [field]: value } : o)),
            }
          : n,
      ),
    );
    this.markUnsaved();
  }

  protected moveOutcome(nodeId: string, outcomeId: string, direction: 'up' | 'down'): void {
    if (this.isReadonly()) return;
    this.pushUndo();
    this.nodes.update((ns) =>
      ns.map((n) => {
        if (n.id !== nodeId) return n;
        const arr = [...n.outcomes];
        const idx = arr.findIndex((o) => o.id === outcomeId);
        const swap = direction === 'up' ? idx - 1 : idx + 1;
        if (idx < 0 || swap < 0 || swap >= arr.length) return n;
        [arr[idx], arr[swap]] = [arr[swap], arr[idx]];
        return { ...n, outcomes: arr };
      }),
    );
    this.markUnsaved();
  }

  // ── Actions CRUD ──────────────────────────────────────────────────────────

  protected addAction(nodeId: string): void {
    if (this.isReadonly()) return;
    this.pushUndo();
    const node = this.nodes().find((n) => n.id === nodeId);
    const action: CanvasAction = {
      id: crypto.randomUUID(),
      actionKey: '',
      executionTrigger: 'OnComplete',
      outcomeKey: '',
      conditionExpression: '',
      sequence: node?.actions.length ?? 0,
      inputMappingJson: '',
      outputMappingJson: '',
      failurePolicy: 'Continue',
      retryCount: 0,
      retryDelaySeconds: 0,
      timeoutSeconds: 0,
      isActive: true,
    };
    this.nodes.update((ns) =>
      ns.map((n) => (n.id === nodeId ? { ...n, actions: [...n.actions, action] } : n)),
    );
    this.markUnsaved();
  }

  protected removeAction(nodeId: string, actionId: string): void {
    if (this.isReadonly()) return;
    this.pushUndo();
    this.nodes.update((ns) =>
      ns.map((n) =>
        n.id === nodeId ? { ...n, actions: n.actions.filter((a) => a.id !== actionId) } : n,
      ),
    );
    this.markUnsaved();
  }

  protected updateActionField(
    nodeId: string,
    actionId: string,
    field: keyof CanvasAction,
    value: unknown,
  ): void {
    if (this.isReadonly()) return;
    this.nodes.update((ns) =>
      ns.map((n) =>
        n.id === nodeId
          ? {
              ...n,
              actions: n.actions.map((a) => (a.id === actionId ? { ...a, [field]: value } : a)),
            }
          : n,
      ),
    );
    this.markUnsaved();
  }

  protected moveAction(nodeId: string, actionId: string, direction: 'up' | 'down'): void {
    if (this.isReadonly()) return;
    this.pushUndo();
    this.nodes.update((ns) =>
      ns.map((n) => {
        if (n.id !== nodeId) return n;
        const arr = [...n.actions];
        const idx = arr.findIndex((a) => a.id === actionId);
        const swap = direction === 'up' ? idx - 1 : idx + 1;
        if (idx < 0 || swap < 0 || swap >= arr.length) return n;
        [arr[idx], arr[swap]] = [arr[swap], arr[idx]];
        return { ...n, actions: arr };
      }),
    );
    this.markUnsaved();
  }

  // ── Variables CRUD ────────────────────────────────────────────────────────

  protected addVariable(): void {
    if (this.isReadonly()) return;
    const v: CanvasVariable = {
      id: crypto.randomUUID(),
      variableKey: '',
      name: '',
      nameAr: '',
      dataType: 'String',
      defaultValue: '',
      isRequired: false,
      isSensitive: false,
      description: '',
      descriptionAr: '',
    };
    this.variables.update((vs) => [...vs, v]);
    this.markUnsaved();
  }

  protected removeVariable(variableId: string): void {
    if (this.isReadonly()) return;
    this.variables.update((vs) => vs.filter((v) => v.id !== variableId));
    this.markUnsaved();
  }

  protected updateVariableField(
    variableId: string,
    field: keyof CanvasVariable,
    value: unknown,
  ): void {
    if (this.isReadonly()) return;
    this.variables.update((vs) =>
      vs.map((v) => (v.id === variableId ? { ...v, [field]: value } : v)),
    );
    this.markUnsaved();
  }

  // ── Validation click-to-navigate ──────────────────────────────────────────

  protected routingIssueField(issue: object): string | null {
    return (issue as { field?: string }).field || null;
  }
  protected navigateToError(
    nodeKey: string | undefined | null,
    errorCode?: string | null,
    field?: string | null,
  ): void {
    if (!nodeKey) {
      if (this.guided() && errorCode && this.isSetupIssue(errorCode)) this.goToAuthoring('setup');
      return;
    }
    const node = this.nodes().find((n) => n.nodeKey === nodeKey);
    if (!node) return;
    if (this.guided() && errorCode === 'MORE_INFO_INVALID' && this.hasSelectedTaskType(node)) {
      this.goToAuthoring('more-info');
      this.guideTask(node, 'more-info');
      return;
    }
    if (this.guided()) this.goToAuthoring('graph');
    this.selectedNodeId.set(node.id);
    this.selectedNodeIds.set([node.id]);
    this.selectedEdgeId.set(null);
    this.patchPropsFromNode(node);
    this.centerOnNode(node.id);
    this.openProperties();

    const tab = this.inferTabFromCode(errorCode);
    this.openPropertySection(tab === 'sla' ? 'advanced' : tab);
    this.inspectorTab.set(
      WorkflowDesignerComponent.tabsFor(node.type).some((t) => t.id === tab) ? tab : 'general',
    );
    if (!errorCode?.startsWith('ROUTING_')) {
      setTimeout(() => {
        const panel = this.host.nativeElement.querySelector('#wf-activity-panel');
        const component = panel?.querySelector(
          tab === 'assignment'
            ? 'app-workflow-role-assignment'
            : tab === 'form'
              ? 'app-workflow-activity-forms'
              : tab === 'sla'
                ? 'app-workflow-activity-sla'
                : 'app-workflow-business-activity, app-workflow-integration-editor',
        );
        component?.closest('details')?.setAttribute('open', '');
        const target = component?.querySelector<HTMLElement>(
          'select:not([disabled]), input:not([disabled]):not([readonly]), button:not([disabled])',
        );
        target?.scrollIntoView({ block: 'nearest' });
        target?.focus();
      });
    }
    if (errorCode?.startsWith('ROUTING_'))
      setTimeout(() => {
        const editor = this.host.nativeElement.querySelector('app-workflow-routing-editor');
        const controls = Array.from(
          editor?.querySelectorAll<HTMLElement>('[data-routing-field]') || [],
        );
        const target =
          controls.find((control) => control.dataset['routingField'] === field) ||
          editor?.querySelector<HTMLElement>('select, input, button');
        const disclosure = target?.closest('details');
        if (disclosure) disclosure.open = true;
        target?.scrollIntoView({ block: 'nearest' });
        target?.focus();
      });
  }

  private inferTabFromCode(code?: string | null): InspectorTab {
    if (!code) return 'general';
    if (code.startsWith('ROUTING_')) return 'actions';
    if (code.startsWith('ACTIVITY_FORM_')) return 'form';
    const lower = code.toLowerCase();
    if (lower.includes('assignment') || lower.includes('role') || lower.includes('group'))
      return 'assignment';
    if (lower.includes('form')) return 'form';
    if (lower.includes('sla') || lower.includes('timer')) return 'sla';
    return 'general';
  }

  // ── Helpers ───────────────────────────────────────────────────────────────

  private markUnsaved(): void {
    this.editRevision++;
    this.validationResult.set(null);
    if (this.routingV4()) this.retryDesignCheck();
    this.saveStatus.set('unsaved');
    this.autosave$.next();
  }

  protected isGateway(type: NodeType): boolean {
    return (
      type === 'ExclusiveGateway' ||
      type === 'InclusiveGateway' ||
      type === 'ParallelGateway' ||
      type === 'JoinGateway'
    );
  }

  protected getNodeName(nodeId: string | undefined | null): string {
    if (!nodeId) return '—';
    return this.nodes().find((n) => n.id === nodeId)?.name || nodeId;
  }

  private defaultNodeName(type: NodeType): string {
    switch (type) {
      case 'Start':
        return 'Start';
      case 'End':
        return 'End';
      case 'ExclusiveGateway':
        return this.routingV4() ? 'Condition' : 'Decision';
      case 'InclusiveGateway':
        return 'Inclusive Gateway';
      case 'ParallelGateway':
        return 'Parallel';
      case 'JoinGateway':
        return 'Join';
      case 'Timer':
        return 'Timer';
      case 'WaitEvent':
        return 'Wait for Event';
      case 'ServiceTask':
        return 'Service Task';
      case 'CallActivity':
        return 'Call Activity';
      case 'ScriptTask':
        return 'Set Variables';
      case 'NotificationTask':
        return 'Notification';
      default:
        return 'New Task';
    }
  }

  private patchPropsFromNode(node: CanvasNode): void {
    const cfg = this.parseConfig(node.configurationJson);
    this.propsForm.patchValue(
      {
        name: node.name,
        nameAr: node.nameAr,
        description: typeof cfg['description'] === 'string' ? (cfg['description'] as string) : '',
        descriptionAr:
          typeof cfg['descriptionAr'] === 'string' ? (cfg['descriptionAr'] as string) : '',
        instructionsEn:
          typeof cfg['instructionsEn'] === 'string' ? (cfg['instructionsEn'] as string) : '',
        instructionsAr:
          typeof cfg['instructionsAr'] === 'string' ? (cfg['instructionsAr'] as string) : '',
        nodePriority: typeof cfg['nodePriority'] === 'number' ? (cfg['nodePriority'] as number) : 0,
        actionKey: node.actionKey,
        assignmentKey: node.assignmentKey,
        assignmentGroupId: node.assignmentGroupId ?? '',
        assignmentPurpose: node.assignmentPurpose ?? '',
        fallbackAssignmentKey:
          typeof cfg['fallbackAssignmentKey'] === 'string'
            ? (cfg['fallbackAssignmentKey'] as string)
            : '',
        requiresClaim:
          typeof cfg['requiresClaim'] === 'boolean' ? (cfg['requiresClaim'] as boolean) : false,
        allowSelfClaim:
          typeof cfg['allowSelfClaim'] === 'boolean' ? (cfg['allowSelfClaim'] as boolean) : false,
        configJson: node.configurationJson || '',
        timerType: (cfg['timerType'] as TimerTypeOption) || 'Duration',
        dueAt: typeof cfg['dueAt'] === 'string' ? toLocalDateTime(cfg['dueAt']) : '',
        duration: typeof cfg['duration'] === 'string' ? (cfg['duration'] as string) : '',
        signalKey: typeof cfg['signalKey'] === 'string' ? (cfg['signalKey'] as string) : '',
        templateKey: typeof cfg['templateKey'] === 'string' ? (cfg['templateKey'] as string) : '',
        failurePolicy: (cfg['failurePolicy'] as NotificationFailurePolicyOption) || 'Continue',
        slaPolicyId: typeof cfg['slaPolicyId'] === 'string' ? (cfg['slaPolicyId'] as string) : '',
        slaDurationHours:
          typeof cfg['slaDurationHours'] === 'number' ? (cfg['slaDurationHours'] as number) : 0,
        slaEscalationKey:
          typeof cfg['slaEscalationKey'] === 'string' ? (cfg['slaEscalationKey'] as string) : '',
        inputMappingJson:
          typeof cfg['inputMappingJson'] === 'string' ? (cfg['inputMappingJson'] as string) : '',
        outputMappingJson:
          typeof cfg['outputMappingJson'] === 'string' ? (cfg['outputMappingJson'] as string) : '',
        formKey: typeof cfg['formKey'] === 'string' ? (cfg['formKey'] as string) : '',
        formSchemaJson:
          typeof cfg['formSchemaJson'] === 'string'
            ? (cfg['formSchemaJson'] as string)
            : cfg['formSchemaJson'] && typeof cfg['formSchemaJson'] === 'object'
              ? JSON.stringify(cfg['formSchemaJson'], null, 2)
              : '',
        setVariablesJson: this.formatSetVariables(cfg['setVariables'] ?? cfg['assignments']),
        eventKey:
          typeof cfg['eventKey'] === 'string'
            ? cfg['eventKey']
            : typeof cfg['signalKey'] === 'string'
              ? cfg['signalKey']
              : '',
        correlationVariable:
          typeof cfg['correlationVariable'] === 'string'
            ? (cfg['correlationVariable'] as string)
            : '',
        definitionKey:
          typeof cfg['definitionKey'] === 'string' ? (cfg['definitionKey'] as string) : '',
        waitForCompletion:
          typeof cfg['waitForCompletion'] === 'boolean'
            ? (cfg['waitForCompletion'] as boolean)
            : true,
        callVersionId: typeof cfg['versionId'] === 'string' ? (cfg['versionId'] as string) : '',
        callInputMappingsJson: JSON.stringify(cfg['inputMappings'] || {}, null, 2),
        callOutputMappingsJson: JSON.stringify(cfg['outputMappings'] || {}, null, 2),
      },
      { emitEvent: false },
    );
    this.formFields.set(this.parseFormFields(cfg['formFields']));
  }

  private parseFormFields(value: unknown): FormFieldRow[] {
    if (!Array.isArray(value)) return [];
    return value.map((raw, index) => {
      const row = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
      const type =
        typeof row['type'] === 'string' &&
        this.formFieldTypes.includes(row['type'] as FormFieldType)
          ? (row['type'] as FormFieldType)
          : 'text';
      return {
        id: typeof row['id'] === 'string' ? row['id'] : crypto.randomUUID(),
        key: typeof row['key'] === 'string' ? row['key'] : `field_${index + 1}`,
        labelEn: typeof row['labelEn'] === 'string' ? row['labelEn'] : '',
        labelAr: typeof row['labelAr'] === 'string' ? row['labelAr'] : '',
        type,
        required: !!row['required'],
        options: Array.isArray(row['options']) ? (row['options'] as string[]).join(', ') : '',
      };
    });
  }

  protected addFormField(): void {
    if (this.isReadonly()) return;
    this.formFields.update((fields) => [
      ...fields,
      {
        id: crypto.randomUUID(),
        key: `field_${fields.length + 1}`,
        labelEn: '',
        labelAr: '',
        type: 'text',
        required: false,
      },
    ]);
    this.applyProps();
  }

  protected removeFormField(id: string): void {
    if (this.isReadonly()) return;
    this.formFields.update((fields) => fields.filter((f) => f.id !== id));
    this.applyProps();
  }

  protected updateFormField(
    id: string,
    field: keyof Omit<FormFieldRow, 'id'>,
    value: string | boolean,
  ): void {
    if (this.isReadonly()) return;
    this.formFields.update((fields) =>
      fields.map((f) => (f.id === id ? { ...f, [field]: value } : f)),
    );
    this.applyProps();
  }

  private formatSetVariables(value: unknown): string {
    if (value == null) return '';
    if (typeof value === 'string') return value;
    try {
      return JSON.stringify(value, null, 2);
    } catch {
      return '';
    }
  }

  private patchEdgeForm(edge: CanvasEdge): void {
    this.edgeForm.patchValue(
      {
        transitionKey: edge.transitionKey,
        labelEn: edge.labelEn,
        labelAr: edge.labelAr,
        descriptionEn: edge.descriptionEn,
        outcomeKey: edge.outcomeKey,
        conditionExpression: edge.conditionExpression,
        isDefault: edge.isDefault,
        priority: edge.priority,
      },
      { emitEvent: false },
    );
  }

  private refreshSelectedForms(): void {
    const node = this.selectedNode();
    const edge = this.selectedEdge();
    if (node) this.patchPropsFromNode(node);
    else if (edge) this.patchEdgeForm(edge);
  }

  private parseConfig(json: string): Record<string, unknown> {
    if (!json?.trim()) return {};
    try {
      const parsed = JSON.parse(json) as unknown;
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }

  private buildConfigurationJson(type: NodeType, v: typeof this.propsForm.value): string {
    const existing = this.parseConfig(
      this.nodes().find((n) => n.id === this.selectedNodeId())?.configurationJson ?? '',
    );
    if (type === 'Timer') {
      const cfg: Record<string, unknown> = {
        ...existing,
        timerType: (v.timerType as string) || 'Duration',
      };
      delete cfg['dueAt'];
      delete cfg['duration'];
      delete cfg['signalKey'];
      if (v.timerType === 'DueDate' && v.dueAt) cfg['dueAt'] = toUtcDateTime(v.dueAt);
      if (v.timerType === 'Duration' && v.duration) cfg['duration'] = v.duration;
      if (v.timerType === 'ExternalSignal' && v.signalKey) cfg['signalKey'] = v.signalKey;
      return JSON.stringify(cfg);
    }
    if (type === 'NotificationTask') {
      return JSON.stringify({
        ...existing,
        templateKey: v.templateKey ?? '',
        failurePolicy: v.failurePolicy ?? 'Continue',
      });
    }
    if (type === 'UserTask' || type === 'MainActivity') {
      const existing = this.parseConfig(
        this.nodes().find((n) => n.id === this.selectedNodeId())?.configurationJson ?? '',
      );
      const cfg: Record<string, unknown> = { ...existing };
      const setOrDelete = (key: string, value: unknown, present: boolean): void => {
        if (present) cfg[key] = value;
        else delete cfg[key];
      };
      setOrDelete('description', v.description, !!v.description?.trim());
      setOrDelete('descriptionAr', v.descriptionAr, !!v.descriptionAr?.trim());
      setOrDelete('instructionsEn', v.instructionsEn, !!v.instructionsEn?.trim());
      setOrDelete('instructionsAr', v.instructionsAr, !!v.instructionsAr?.trim());
      setOrDelete('nodePriority', v.nodePriority, (v.nodePriority ?? 0) > 0);
      setOrDelete(
        'fallbackAssignmentKey',
        v.fallbackAssignmentKey,
        !!v.fallbackAssignmentKey?.trim(),
      );
      setOrDelete('requiresClaim', true, !!v.requiresClaim);
      setOrDelete('allowSelfClaim', true, !!v.allowSelfClaim);
      if (!this.workspace()) {
        setOrDelete('slaPolicyId', v.slaPolicyId, !!v.slaPolicyId?.trim());
        setOrDelete('slaDurationHours', v.slaDurationHours, (v.slaDurationHours ?? 0) > 0);
        setOrDelete('slaEscalationKey', v.slaEscalationKey, !!v.slaEscalationKey?.trim());
        setOrDelete('inputMappingJson', v.inputMappingJson, !!v.inputMappingJson?.trim());
        setOrDelete('outputMappingJson', v.outputMappingJson, !!v.outputMappingJson?.trim());
        setOrDelete('formKey', v.formKey, !!v.formKey?.trim());
      }
      if (!this.workspace()) {
        const fields = this.formFields()
          .map(({ key, labelEn, labelAr, type: fieldType, required, options }) => ({
            key: key.trim(),
            labelEn: labelEn.trim(),
            labelAr: labelAr.trim(),
            type: fieldType,
            required: !!required,
            ...(fieldType === 'select'
              ? {
                  options: (options || '')
                    .split(',')
                    .map((s) => s.trim())
                    .filter(Boolean),
                }
              : {}),
          }))
          .filter((f) => f.key.length > 0);
        if (fields.length > 0) cfg['formFields'] = fields;
        else delete cfg['formFields'];
        if (v.formSchemaJson?.trim()) {
          try {
            cfg['formSchemaJson'] = JSON.parse(v.formSchemaJson) as unknown;
          } catch {
            cfg['formSchemaJson'] = v.formSchemaJson;
          }
        } else {
          delete cfg['formSchemaJson'];
        }
      }
      return Object.keys(cfg).length ? JSON.stringify(cfg) : '';
    }
    if (type === 'CallActivity') {
      const parseMapping = (text: string | null | undefined) => {
        try {
          return JSON.parse(text || '{}') as unknown;
        } catch {
          return text;
        }
      };
      return JSON.stringify({
        ...existing,
        definitionKey: v.definitionKey ?? '',
        waitForCompletion: v.waitForCompletion ?? true,
        versionId: v.callVersionId?.trim() || null,
        inputMappings: parseMapping(v.callInputMappingsJson),
        outputMappings: parseMapping(v.callOutputMappingsJson),
      });
    }
    if (type === 'ScriptTask') {
      const raw = (v.setVariablesJson ?? '').trim();
      // Legacy assignments are replaced when the user edits the canonical field.
      delete existing['assignments'];
      if (!raw) return JSON.stringify({ ...existing, setVariables: {} });
      try {
        return JSON.stringify({ ...existing, setVariables: JSON.parse(raw) as unknown });
      } catch {
        return JSON.stringify({ ...existing, setVariables: raw });
      }
    }
    if (type === 'WaitEvent') {
      delete existing['signalKey'];
      return JSON.stringify({
        ...existing,
        eventKey: v.eventKey ?? '',
        correlationVariable: v.correlationVariable ?? '',
      });
    }
    if (type === 'ServiceTask') {
      const raw = (v.configJson ?? '').trim();
      if (!raw) return '';
      try {
        return JSON.stringify(JSON.parse(raw) as unknown);
      } catch {
        return raw;
      }
    }
    return (v.configJson ?? '').trim();
  }

  // ── SVG helpers ───────────────────────────────────────────────────────────

  protected nodeCenterX(n: CanvasNode): number {
    return this.isGateway(n.type) ? n.x : n.x + this.nodeWidth(n) / 2;
  }

  protected nodeCenterY(n: CanvasNode): number {
    return this.isGateway(n.type) ? n.y : n.y + this.nodeHeight(n) / 2;
  }

  private nodeCenter(n: CanvasNode): { x: number; y: number } {
    if (n.type === 'Start' || n.type === 'End') return { x: n.x, y: n.y };
    if (this.isGateway(n.type)) return { x: n.x, y: n.y };
    return { x: n.x + this.nodeWidth(n) / 2, y: n.y + this.nodeHeight(n) / 2 };
  }

  private nodeBounds(n: CanvasNode): { x: number; y: number; w: number; h: number } {
    if (n.type === 'Start' || n.type === 'End') {
      const r = 26;
      return { x: n.x - r, y: n.y - r, w: r * 2, h: r * 2 };
    }
    if (this.isGateway(n.type)) {
      const r = GATEWAY_R;
      return { x: n.x - r, y: n.y - r, w: r * 2, h: r * 2 };
    }
    return { x: n.x, y: n.y, w: this.nodeWidth(n), h: this.nodeHeight(n) };
  }

  private anchorOnSide(
    n: CanvasNode,
    side: 'left' | 'right' | 'top' | 'bottom',
  ): { x: number; y: number } {
    const b = this.nodeBounds(n);
    const cx = b.x + b.w / 2;
    const cy = b.y + b.h / 2;
    switch (side) {
      case 'left':
        return { x: b.x, y: cy };
      case 'right':
        return { x: b.x + b.w, y: cy };
      case 'top':
        return { x: cx, y: b.y };
      case 'bottom':
        return { x: cx, y: b.y + b.h };
    }
  }

  /**
   * Choose exit/entry sides from relative node placement so arrows stay flexible after drag.
   */
  private pickEdgeSides(
    from: CanvasNode,
    to: CanvasNode,
  ): {
    fromSide: 'left' | 'right' | 'top' | 'bottom';
    toSide: 'left' | 'right' | 'top' | 'bottom';
  } {
    const a = this.nodeCenter(from);
    const b = this.nodeCenter(to);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const absX = Math.abs(dx);
    const absY = Math.abs(dy);

    // Mostly horizontal → left/right
    if (absX >= absY * 0.85) {
      if (dx >= 0) return { fromSide: 'right', toSide: 'left' };
      return { fromSide: 'left', toSide: 'right' };
    }

    // Mostly vertical → top/bottom
    if (dy >= 0) return { fromSide: 'bottom', toSide: 'top' };
    return { fromSide: 'top', toSide: 'bottom' };
  }

  private sideNormal(side: 'left' | 'right' | 'top' | 'bottom'): { x: number; y: number } {
    switch (side) {
      case 'left':
        return { x: -1, y: 0 };
      case 'right':
        return { x: 1, y: 0 };
      case 'top':
        return { x: 0, y: -1 };
      case 'bottom':
        return { x: 0, y: 1 };
    }
  }

  /** Fan parallel edges so overlapping routes separate slightly. */
  private edgeLaneOffset(e: CanvasEdge): number {
    const siblings = this.edges().filter(
      (x) => x.fromNodeId === e.fromNodeId && x.toNodeId === e.toNodeId,
    );
    if (siblings.length <= 1) return 0;
    const idx = siblings.findIndex((x) => x.id === e.id);
    return (idx - (siblings.length - 1) / 2) * 14;
  }

  /**
   * Flexible orthogonal route with rounded elbows (adapts after drag/drop).
   */
  private buildOrthogonalPath(
    x1: number,
    y1: number,
    fromSide: 'left' | 'right' | 'top' | 'bottom',
    x2: number,
    y2: number,
    toSide: 'left' | 'right' | 'top' | 'bottom',
    lane = 0,
  ): string {
    const stub = 28;
    const n1 = this.sideNormal(fromSide);
    const n2 = this.sideNormal(toSide);
    const sx = x1 + n1.x * stub;
    const sy = y1 + n1.y * stub;
    const ex = x2 + n2.x * stub;
    const ey = y2 + n2.y * stub;

    // Mid routing: prefer H-V-H or V-H-V based on start direction
    const points: { x: number; y: number }[] = [
      { x: x1, y: y1 },
      { x: sx, y: sy },
    ];

    if (fromSide === 'left' || fromSide === 'right') {
      // Horizontal first
      let midX = (sx + ex) / 2 + lane;
      // If stubs overlap in x (stacked nodes), push mid past both
      if ((fromSide === 'right' && midX < sx) || (fromSide === 'left' && midX > sx)) {
        midX = sx + n1.x * Math.max(40, Math.abs(ex - sx) * 0.5);
      }
      if (Math.abs(sy - ey) < 1) {
        points.push({ x: ex, y: ey });
      } else {
        points.push({ x: midX, y: sy });
        points.push({ x: midX, y: ey });
        points.push({ x: ex, y: ey });
      }
    } else {
      // Vertical first
      let midY = (sy + ey) / 2 + lane;
      if ((fromSide === 'bottom' && midY < sy) || (fromSide === 'top' && midY > sy)) {
        midY = sy + n1.y * Math.max(40, Math.abs(ey - sy) * 0.5);
      }
      if (Math.abs(sx - ex) < 1) {
        points.push({ x: ex, y: ey });
      } else {
        points.push({ x: sx, y: midY });
        points.push({ x: ex, y: midY });
        points.push({ x: ex, y: ey });
      }
    }

    points.push({ x: x2, y: y2 });
    return this.roundedPolyline(points, 10);
  }

  /** Convert polyline points to SVG path with rounded corners. */
  private roundedPolyline(pts: { x: number; y: number }[], radius: number): string {
    if (pts.length < 2) return '';
    if (pts.length === 2) {
      return `M ${pts[0].x} ${pts[0].y} L ${pts[1].x} ${pts[1].y}`;
    }

    let d = `M ${pts[0].x} ${pts[0].y}`;
    for (let i = 1; i < pts.length - 1; i++) {
      const prev = pts[i - 1];
      const curr = pts[i];
      const next = pts[i + 1];
      const v1x = curr.x - prev.x;
      const v1y = curr.y - prev.y;
      const v2x = next.x - curr.x;
      const v2y = next.y - curr.y;
      const len1 = Math.hypot(v1x, v1y) || 1;
      const len2 = Math.hypot(v2x, v2y) || 1;
      const r = Math.min(radius, len1 / 2, len2 / 2);
      const p1x = curr.x - (v1x / len1) * r;
      const p1y = curr.y - (v1y / len1) * r;
      const p2x = curr.x + (v2x / len2) * r;
      const p2y = curr.y + (v2y / len2) * r;
      d += ` L ${p1x} ${p1y} Q ${curr.x} ${curr.y} ${p2x} ${p2y}`;
    }
    const last = pts[pts.length - 1];
    d += ` L ${last.x} ${last.y}`;
    return d;
  }

  protected edgeAnchors(e: CanvasEdge): {
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    fromSide: 'left' | 'right' | 'top' | 'bottom';
    toSide: 'left' | 'right' | 'top' | 'bottom';
  } | null {
    const from = this.nodes().find((n) => n.id === e.fromNodeId);
    const to = this.nodes().find((n) => n.id === e.toNodeId);
    if (!from || !to) return null;
    const { fromSide, toSide } = this.pickEdgeSides(from, to);
    const a = this.anchorOnSide(from, fromSide);
    const b = this.anchorOnSide(to, toSide);
    return { x1: a.x, y1: a.y, x2: b.x, y2: b.y, fromSide, toSide };
  }

  protected edgePath(e: CanvasEdge): string {
    const a = this.edgeAnchors(e);
    if (!a) return '';
    const lane = this.edgeLaneOffset(e);
    return this.buildOrthogonalPath(a.x1, a.y1, a.fromSide, a.x2, a.y2, a.toSide, lane);
  }

  protected edgeCaption(edge: CanvasEdge): string {
    if (!this.routingV4())
      return edge.labelEn || (edge.outcomeKey !== edge.transitionKey ? edge.outcomeKey : '');
    if (edge.labelEn)
      return edge.labelEn === 'Always' && this.locale.isRtl() ? 'دائماً' : edge.labelEn;
    const source = this.nodes().find((n) => n.id === edge.fromNodeId);
    if (source && !isRoutingGate(source.type)) return this.locale.isRtl() ? 'دائماً' : 'Always';
    const routing =
      source &&
      (this.parseConfig(source.configurationJson || '{}')['routing'] as
        RoutingConfiguration | undefined);
    if (routing?.fallbackTransitionKey === edge.transitionKey)
      return this.locale.isRtl() ? 'خلاف ذلك' : 'Otherwise';
    if (source?.type === 'JoinGateway')
      return this.locale.isRtl() ? 'المتابعة مرة واحدة' : 'Continue once';
    return routing?.routes.find((r) => r.transitionKey === edge.transitionKey)?.always
      ? this.locale.isRtl()
        ? 'دائماً'
        : 'Always'
      : '';
  }
  protected edgeLabelPos(e: CanvasEdge): { x: number; y: number } {
    const a = this.edgeAnchors(e);
    if (!a) return { x: 0, y: 0 };
    return {
      x: (a.x1 + a.x2) / 2,
      y: (a.y1 + a.y2) / 2 - 10,
    };
  }

  /** Live preview while dragging a new connection — same smart routing. */
  protected drawingEdgePath(): string {
    const de = this.drawingEdge();
    if (!de) return '';
    const from = this.nodes().find((n) => n.id === de.fromNodeId);
    if (!from) {
      return `M ${de.x1} ${de.y1} L ${de.x2} ${de.y2}`;
    }
    const hoverId = this.connectHoverNodeId();
    const to = hoverId ? this.nodes().find((n) => n.id === hoverId) : null;
    if (to) {
      const { fromSide, toSide } = this.pickEdgeSides(from, to);
      const a = this.anchorOnSide(from, fromSide);
      const b = this.anchorOnSide(to, toSide);
      return this.buildOrthogonalPath(a.x, a.y, fromSide, b.x, b.y, toSide);
    }
    // Free cursor: exit from best side toward cursor
    const c = this.nodeCenter(from);
    const dx = de.x2 - c.x;
    const dy = de.y2 - c.y;
    const fromSide: 'left' | 'right' | 'top' | 'bottom' =
      Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? 'right' : 'left') : dy >= 0 ? 'bottom' : 'top';
    const a = this.anchorOnSide(from, fromSide);
    const toSide: 'left' | 'right' | 'top' | 'bottom' =
      fromSide === 'right'
        ? 'left'
        : fromSide === 'left'
          ? 'right'
          : fromSide === 'bottom'
            ? 'top'
            : 'bottom';
    return this.buildOrthogonalPath(a.x, a.y, fromSide, de.x2, de.y2, toSide);
  }

  protected nodeColor(type: NodeType): string {
    switch (type) {
      case 'Start':
        return '#16a34a';
      case 'End':
        return '#dc2626';
      case 'ExclusiveGateway':
        return '#d97706';
      case 'InclusiveGateway':
        return '#db2777';
      case 'ParallelGateway':
        return '#0891b2';
      case 'JoinGateway':
        return '#0e7490';
      case 'Timer':
        return '#ca8a04';
      case 'WaitEvent':
        return '#ea580c';
      case 'ServiceTask':
        return '#2563eb';
      case 'CallActivity':
        return '#4f46e5';
      case 'ScriptTask':
        return '#0d9488';
      case 'NotificationTask':
        return '#7c3aed';
      default:
        return '#5040D6';
    }
  }

  /** Theme-aware task node body fill/stroke for SVG (reads CSS vars from shell). */
  protected taskFill(selected: boolean): string {
    return selected ? 'var(--ds-node-task-bg-sel)' : 'var(--ds-node-task-bg)';
  }

  protected taskStroke(selected: boolean): string {
    return selected ? 'var(--ds-node-task-stroke-sel)' : 'var(--ds-node-task-stroke)';
  }

  protected nodeLabelFill(): string {
    return 'var(--ds-node-label)';
  }
  protected nodeSubLabelFill(): string {
    return 'var(--ds-node-sublabel)';
  }
  protected edgeStroke(): string {
    return 'var(--ds-edge)';
  }
  protected edgeSelectedStroke(): string {
    return 'var(--ds-edge-selected)';
  }
  protected edgeDefaultStroke(): string {
    return 'var(--ds-edge-default)';
  }
  protected gridDotFill(): string {
    return 'var(--ds-grid-dot)';
  }

  protected startFill(selected: boolean): string {
    return this.theme.isDark()
      ? selected
        ? '#15803d'
        : '#166534'
      : selected
        ? '#16a34a'
        : '#22c55e';
  }

  protected startStroke(selected: boolean): string {
    return this.theme.isDark()
      ? selected
        ? '#4ade80'
        : '#16a34a'
      : selected
        ? '#14532d'
        : '#15803d';
  }

  protected endFill(selected: boolean): string {
    return this.theme.isDark()
      ? selected
        ? '#7f1d1d'
        : '#450a0a'
      : selected
        ? '#dc2626'
        : '#ef4444';
  }

  protected endStroke(selected: boolean): string {
    return this.theme.isDark()
      ? selected
        ? '#f87171'
        : '#dc2626'
      : selected
        ? '#7f1d1d'
        : '#b91c1c';
  }

  protected gatewayFill(selected: boolean): string {
    return this.theme.isDark()
      ? selected
        ? '#422006'
        : '#1c0f02'
      : selected
        ? '#fffbeb'
        : '#ffffff';
  }

  protected trackById(_i: number, item: { id: string }): string {
    return item.id;
  }

  protected async goBack(): Promise<void> {
    if (this.editorContext) {
      this.editorContext.close();
      return;
    }
    await this.leaveTo(['/admin/workflow/definitions', this.definitionId(), 'versions']);
  }

  protected readonly canHaveEdge = (type: NodeType): boolean => type !== 'End';

  protected truncateText(text: string, maxChars: number): string {
    if (!text) return '';
    return text.length > maxChars ? text.slice(0, maxChars - 1) + '…' : text;
  }

  protected nodeSubLabel(n: CanvasNode): string {
    if (n.type === 'UserTask' || n.type === 'MainActivity') {
      const roles = this.parseConfig(n.configurationJson || '{}')['assignmentRoleIds'];
      if (Array.isArray(roles) && roles.length)
        return roles.length + (this.locale.locale() === 'ar' ? ' أدوار' : ' roles');
      return this.selectedAssignmentGroupName(n.assignmentGroupId) || n.assignmentKey || '';
    }
    if (n.type === 'ServiceTask' && n.actionKey) return n.actionKey;
    if (n.type === 'CallActivity') {
      const cfg = this.parseConfig(n.configurationJson);
      return typeof cfg['definitionKey'] === 'string' ? (cfg['definitionKey'] as string) : '';
    }
    if (n.type === 'ScriptTask') {
      const cfg = this.parseConfig(n.configurationJson);
      return cfg['setVariables'] ? 'setVariables' : '';
    }
    if (n.type === 'WaitEvent') {
      const cfg = this.parseConfig(n.configurationJson);
      return typeof cfg['eventKey'] === 'string' ? (cfg['eventKey'] as string) : '';
    }
    if (n.type === 'Timer') {
      const cfg = this.parseConfig(n.configurationJson);
      return typeof cfg['timerType'] === 'string' ? (cfg['timerType'] as string) : '';
    }
    return '';
  }

  protected paletteNodesInCategory(categoryId: string): typeof this.paletteNodes {
    const q = this.paletteSearch().toLowerCase().trim();
    return this.paletteNodes.filter(
      (p) =>
        p.category === categoryId &&
        (!q || p.label.toLowerCase().includes(q) || p.type.toLowerCase().includes(q)),
    );
  }

  // ── Panel resize handles ──────────────────────────────────────────────────

  protected startDrawerResize(event: MouseEvent): void {
    event.preventDefault();
    this.drawerResizing = true;
    this.drawerResizeStartY = event.clientY;
    this.drawerResizeStartH = this.drawerHeight();
  }

  // ── Quick-add node ────────────────────────────────────────────────────────

  protected quickAddBtnPos(n: CanvasNode): { x: number; y: number } {
    // Keep quick-add below the outbound port so it never steals connect drags
    if (this.isGateway(n.type)) return { x: n.x + GATEWAY_R + 10, y: n.y + GATEWAY_R + 18 };
    if (n.type === 'Start') return { x: n.x + 28, y: n.y + 40 };
    return { x: n.x + this.nodeWidth(n) + 10, y: n.y + this.nodeHeight(n) / 2 + 26 };
  }

  protected quickAddNode(type: NodeType, protocol?: string): void {
    if (this.isReadonly()) return;
    const sourceId = this.quickAddSourceId();
    if (!sourceId) return;
    const source = this.nodes().find((n) => n.id === sourceId);
    if (!source) return;
    if (this.hierarchical()) {
      this.addNode(type, source.x, source.y + this.nodeHeight(source) + 100, protocol);
      const target = this.selectedNode();
      if (target && target.id !== sourceId) this.connectHierarchyNodes(sourceId, target.id);
      this.quickAddSourceId.set(null);
      return;
    }
    const gap = this.isGateway(source.type) ? GATEWAY_R * 2 + 100 : NODE_W + 100;
    const x = source.x + gap;
    const y = source.y;
    const id = crypto.randomUUID();
    const key = `${type.toLowerCase()}_${Date.now()}`;
    const newNode: CanvasNode = {
      id,
      nodeKey: key,
      type,
      name: this.defaultNodeName(type),
      nameAr: '',
      actionKey: '',
      assignmentKey: '',
      assignmentGroupId: '',
      assignmentPurpose: '',
      configurationJson: '',
      x,
      y,
      outcomes: [],
      actions: [],
    };
    const edge: CanvasEdge = {
      id: crypto.randomUUID(),
      fromNodeId: sourceId,
      toNodeId: id,
      transitionKey: `transition_${Date.now()}`,
      labelEn: '',
      labelAr: '',
      descriptionEn: '',
      outcomeKey: '',
      conditionExpression: '',
      isDefault: false,
      priority: this.edges().filter((e) => e.fromNodeId === sourceId).length,
    };
    this.pushUndo();
    if (type === 'ServiceTask') {
      newNode.actionKey = 'http.request';
      newNode.configurationJson = JSON.stringify({
        protocol: protocol || 'Rest',
        required: protocol !== 'Sms',
        method: 'GET',
        path: '/',
        timeoutSeconds: 30,
        maxAttempts: 3,
        retryDelaySeconds: 10,
      });
    }
    if (protocol === 'Sms') newNode.name = 'SMS';
    if (type === 'NotificationTask')
      newNode.configurationJson = JSON.stringify({
        channels: 'Email',
        required: false,
        failurePolicy: 'Retry',
        maxAttempts: 3,
      });
    this.nodes.update((ns) => [...ns, newNode]);
    this.ensureSimpleActions();
    if (this.routingV4()) this.connectRoutingNodes(sourceId, id);
    else this.edges.update((es) => [...es, edge]);
    this.quickAddSourceId.set(null);
    this.selectedNodeId.set(id);
    this.selectedNodeIds.set([id]);
    this.selectedEdgeId.set(null);
    this.inspectorTab.set('general');
    this.patchPropsFromNode(newNode);
    this.markUnsaved();
    this.openProperties();
  }

  private connectHierarchyNodes(sourceId: string, targetId: string): void {
    if (this.routingV4()) {
      this.connectRoutingNodes(sourceId, targetId);
      return;
    }
    this.edges.update((edges) => [
      ...edges.filter(
        (e) => e.fromNodeId !== sourceId || !!e.conditionExpression || !!e.outcomeKey,
      ),
      {
        id: crypto.randomUUID(),
        fromNodeId: sourceId,
        toNodeId: targetId,
        transitionKey: `route_${crypto.randomUUID()}`,
        labelEn: '',
        labelAr: '',
        descriptionEn: '',
        outcomeKey: '',
        conditionExpression: '',
        isDefault: true,
        priority: 0,
      },
    ]);
    this.markUnsaved();
  }

  protected connectToEnd(): void {
    const sourceId = this.quickAddSourceId();
    const end = this.nodes().find((n) => n.type === 'End');
    if (sourceId && end && !this.isReadonly()) {
      this.pushUndo();
      this.connectHierarchyNodes(sourceId, end.id);
    }
    this.quickAddSourceId.set(null);
  }
  protected hierarchyDestinations(): CanvasNode[] {
    return this.nodes().filter(
      (node) =>
        node.id !== this.quickAddSourceId() &&
        node.type !== 'Start' &&
        !this.parseConfig(node.configurationJson || '{}')['triggerBinding'],
    );
  }
  protected connectToExisting(targetId: string): void {
    const sourceId = this.quickAddSourceId();
    if (
      sourceId &&
      this.hierarchyDestinations().some((node) => node.id === targetId) &&
      !this.isReadonly()
    ) {
      this.pushUndo();
      this.connectHierarchyNodes(sourceId, targetId);
    }
    this.quickAddSourceId.set(null);
  }
}

interface DesignerActivityConfiguration extends Record<string, unknown> {
  activityStatusCode?: string;
  taskTypeStatusCode?: string;
  stepStatusCode?: string;
  slaPolicyId?: string;
  rejectTargetNodeKey?: string;
  triggerBinding?: { sourceNodeKey: string; trigger: string };
  events?: {
    id: string;
    kind: string;
    name?: string;
    required?: boolean;
    trigger: string;
    configuration: Record<string, unknown>;
  }[];
}
