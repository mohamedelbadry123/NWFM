import { DatePipe } from '@angular/common';
import {
  Component,
  computed,
  effect,
  inject,
  input,
  model,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { PrimeTemplate } from 'primeng/api';
import { ButtonModule } from 'primeng/button';
import { DialogModule } from 'primeng/dialog';
import { MessageModule } from 'primeng/message';
import { Textarea } from 'primeng/textarea';
import { DynamicFormRendererComponent } from '@nwfm/shared/components/dynamic-form/dynamic-form-renderer.component';
import { OperationsApiService, apiErrorMessage } from '@ops/core/api/operations-api.service';
import { TaskOutcome } from '@ops/core/api/operations.models';
import { LocaleService } from '@ops/core/i18n/locale.service';
import { FormFilesContext } from '@ops/core/interceptors/shared-api.interceptor';
import { ResolvedStepMapping, withPrefill } from './step-mapping';
import { newRequestId } from './task-display';

/** One form to show: the active form of an open step (fill), or any submitted visit (preview). */
export interface StepFormView {
  mode: 'fill' | 'preview';
  workItemId: string;
  stepName: string;
  formId: string;
  versionNo: number;
  schemaJson: string | null;
  /** The Form Engine context this form's files and submission belong to. */
  contextId: string;
  /** The visit the submission answers (fill only). */
  visitId: string | null;
  answers: Record<string, unknown> | null;
  mapping: ResolvedStepMapping | null;
  /** The outcome Submit sends (fill only). */
  outcome: TaskOutcome | null;
  submittedAt?: string | null;
  submittedBy?: string | null;
}

/** What a submission did: opened the step's next form, or finished the step. */
export interface StepFormResult {
  workItemId: string;
  visitId: string | null;
}

/**
 * The step's Form Engine form in a popup, drawn by the management app's renderer — the same fields,
 * sections, media, signature and map. Filling ends with a single Submit: the answers decide the
 * route (the next form of this step, or the next step of the workflow) on the server.
 */
@Component({
  selector: 'ops-step-form-dialog',
  standalone: true,
  imports: [
    DatePipe,
    FormsModule,
    PrimeTemplate,
    DialogModule,
    ButtonModule,
    MessageModule,
    Textarea,
    DynamicFormRendererComponent,
  ],
  template: `
    <p-dialog
      [visible]="visible()"
      (visibleChange)="visible.set($event)"
      [modal]="true"
      appendTo="body"
      [maximizable]="true"
      [draggable]="true"
      [resizable]="false"
      [style]="{ width: '960px' }"
      [breakpoints]="{ '960px': '95vw' }"
    >
      <ng-template pTemplate="header">
        <div class="flex min-w-0 flex-wrap items-center gap-2">
          <i
            class="pi text-[var(--p-primary-color)]"
            [class.pi-pencil]="view()?.mode === 'fill'"
            [class.pi-eye]="view()?.mode === 'preview'"
          ></i>
          <span class="truncate text-lg font-semibold">{{ view()?.stepName }}</span>
          @if (formName()) {
            <span class="text-sm text-[var(--p-text-muted-color)]">· {{ formName() }}</span>
          }
          <span class="app-badge app-badge--code">v{{ view()?.versionNo }}</span>
        </div>
      </ng-template>

      @if (view(); as form) {
        <div class="flex flex-col gap-3">
          @if (form.mode === 'preview' && form.submittedAt) {
            <p-message severity="secondary" styleClass="w-full">
              <span class="text-sm">
                {{ t('Submitted', 'أُرسل') }} {{ form.submittedAt | date: 'yyyy-MM-dd HH:mm' }}
                @if (form.submittedBy) {
                  — {{ form.submittedBy }}
                }
              </span>
            </p-message>
          }
          @if (form.mode === 'fill' && form.mapping?.state === 'waiting') {
            <p-message
              severity="info"
              styleClass="w-full"
              [text]="
                t(
                  'The workflow is still preparing values for this form. Refresh in a moment before submitting.',
                  'لا يزال سير العمل يجهز قيماً لهذا النموذج. حدّث بعد قليل قبل الإرسال.'
                )
              "
            />
          }
          @if (form.mode === 'fill' && form.mapping?.state === 'invalid') {
            <p-message
              severity="error"
              styleClass="w-full"
              [text]="
                t(
                  'The values prepared for this form do not match it, so it cannot be submitted. Ask an administrator to check the step mapping.',
                  'القيم المجهزة لهذا النموذج لا تطابقه، لذا لا يمكن إرساله. اطلب من المسؤول مراجعة ربط الخطوة.'
                )
              "
            />
          }
          @if (hasLocked()) {
            <p class="text-xs text-[var(--p-text-muted-color)]">
              {{
                t(
                  'Fields marked with a side bar are set by the workflow and cannot be changed.',
                  'الحقول المعلّمة بشريط جانبي قيمتها محددة من سير العمل ولا يمكن تعديلها.'
                )
              }}
            </p>
          }

          @if (definition(); as def) {
            <app-dynamic-form-renderer
              [definition]="def"
              [formId]="form.mode === 'fill' ? form.formId : null"
              [versionNo]="form.versionNo"
              [contextType]="form.mode === 'fill' ? 'WorkItem' : null"
              [contextId]="form.mode === 'fill' ? form.contextId : null"
              [answers]="answers()"
              [readOnly]="form.mode === 'preview' || blocked()"
              [lockedValues]="locked()"
              [nullKeys]="nullKeys()"
              [emptyMessage]="t('This form has no fields.', 'لا يحتوي هذا النموذج على حقول.')"
            />
          } @else {
            <p-message
              severity="error"
              styleClass="w-full"
              [text]="
                t(
                  'The form version could not be loaded. Refresh the request and try again.',
                  'تعذر تحميل إصدار النموذج. حدّث الطلب وحاول مرة أخرى.'
                )
              "
            />
          }

          @if (form.mode === 'fill') {
            <div class="flex flex-col gap-1.5 border-t border-[var(--app-border)] pt-3">
              <label for="step-form-comment" class="text-sm font-medium">
                {{ t('Comment', 'تعليق') }}
                @if (form.outcome?.requiresComment) {
                  <span class="text-red-500">*</span>
                }
              </label>
              <textarea
                pTextarea
                id="step-form-comment"
                rows="2"
                maxlength="4000"
                class="w-full"
                [(ngModel)]="comment"
                [disabled]="busy()"
              ></textarea>
            </div>
            @if (!form.outcome) {
              <p-message
                severity="warn"
                styleClass="w-full"
                [text]="
                  t(
                    'This step has no active outcome to submit with. Ask an administrator to check the workflow.',
                    'لا توجد نتيجة فعالة لهذه الخطوة للإرسال بها. اطلب من المسؤول مراجعة سير العمل.'
                  )
                "
              />
            }
            @if (error()) {
              <p-message severity="error" [text]="error()" styleClass="w-full" />
            }
          }
        </div>
      }

      <ng-template pTemplate="footer">
        @if (view()?.mode === 'fill') {
          <p-button
            [label]="t('Cancel', 'إلغاء')"
            severity="secondary"
            [text]="true"
            [disabled]="busy()"
            (onClick)="visible.set(false)"
          />
          <p-button
            [label]="t('Submit', 'إرسال')"
            icon="pi pi-send"
            [loading]="busy()"
            [disabled]="busy() || blocked() || !view()?.outcome || !definition()"
            (onClick)="submit()"
          />
        } @else {
          <p-button
            [label]="t('Close', 'إغلاق')"
            severity="secondary"
            [outlined]="true"
            (onClick)="visible.set(false)"
          />
        }
      </ng-template>
    </p-dialog>
  `,
})
export class StepFormDialogComponent {
  protected readonly locale = inject(LocaleService);
  private readonly api = inject(OperationsApiService);
  private readonly files = inject(FormFilesContext);

  readonly visible = model.required<boolean>();
  readonly view = input<StepFormView | null>(null);
  readonly submitted = output<StepFormResult>();

  private readonly renderer = viewChild(DynamicFormRendererComponent);
  protected comment = '';
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  /** One key per submit intent: a retry after a lost response is a replay, not a second submission. */
  private requestId = newRequestId();

  protected readonly definition = computed<Record<string, unknown> | null>(() => {
    const json = this.view()?.schemaJson;
    if (!json) return null;
    try {
      return JSON.parse(json) as Record<string, unknown>;
    } catch {
      return null;
    }
  });

  protected readonly formName = computed(() => {
    const def = this.definition();
    if (!def) return '';
    return this.locale.name(def['name_en'] as string | null, def['name_ar'] as string | null);
  });

  protected readonly locked = computed(() => {
    const mapping = this.view()?.mapping;
    return mapping?.state === 'ready' && Object.keys(mapping.locked).length ? mapping.locked : null;
  });

  protected readonly hasLocked = computed(() => !!this.locked() && this.view()?.mode === 'fill');

  protected readonly answers = computed(() => {
    const view = this.view();
    if (!view) return null;
    const base = view.answers ?? {};
    return view.mode === 'fill' && view.mapping?.state === 'ready'
      ? withPrefill(base, view.mapping.prefill)
      : base;
  });

  protected readonly nullKeys = computed(() => {
    const mapping = this.view()?.mapping;
    if (mapping?.state !== 'ready') return null;
    const keys = Object.keys(mapping.prefill).filter((key) => mapping.prefill[key] === null);
    return keys.length ? keys : null;
  });

  /** A mapping still running or not matching the form keeps it read-only, as the server would refuse it. */
  protected readonly blocked = computed(() => {
    const state = this.view()?.mapping?.state;
    return state === 'waiting' || state === 'invalid';
  });

  constructor() {
    effect(() => {
      const view = this.view();
      const open = this.visible();
      // The shared media components fetch files by id; this app serves them through their work item.
      this.files.workItemId.set(open && view ? view.workItemId : null);
      if (open && view) {
        this.comment = '';
        this.error.set('');
        this.requestId = newRequestId();
      }
    });
  }

  protected t(en: string, ar: string): string {
    return this.locale.t(en, ar);
  }

  protected submit(): void {
    const view = this.view();
    const renderer = this.renderer();
    if (!view || !renderer || !view.outcome || this.busy() || this.blocked()) return;
    if (!renderer.validate()) {
      this.error.set(
        this.t(
          `Complete the highlighted fields (${renderer.invalidCount()} left).`,
          `أكمل الحقول المحددة (المتبقي ${renderer.invalidCount()}).`,
        ),
      );
      return;
    }
    const comment = this.comment.trim();
    if ((view.outcome.requiresComment || /reject/i.test(view.outcome.outcomeKey)) && !comment) {
      this.error.set(this.t('Add a comment to submit.', 'أضف تعليقاً للإرسال.'));
      return;
    }
    this.busy.set(true);
    this.error.set('');
    this.api
      .act(view.workItemId, {
        requestId: this.requestId,
        action: view.outcome.outcomeKey,
        comment: comment || null,
        formValues: renderer.payload(),
        formVisitId: view.visitId,
      })
      .subscribe({
        next: () => {
          this.busy.set(false);
          this.submitted.emit({ workItemId: view.workItemId, visitId: view.visitId });
        },
        error: (e) => {
          this.busy.set(false);
          this.error.set(
            apiErrorMessage(e, this.t('The form could not be submitted.', 'تعذر إرسال النموذج.')),
          );
        },
      });
  }
}
