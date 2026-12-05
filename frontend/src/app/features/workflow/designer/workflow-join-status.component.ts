import { ChangeDetectionStrategy, Component, inject, input, output } from '@angular/core';
import { LocaleService } from '@core/i18n/locale.service';
import { WorkflowStatusSelectComponent } from './workflow-status-select.component';
import type { BranchStatusOutcome, JoinStatusDecision } from './business-status-rules';

@Component({
  selector: 'app-workflow-join-status',
  imports: [WorkflowStatusSelectComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: ` <section class="space-y-2">
    <h4>{{ t('Activity status at join', 'حالة النشاط عند التقاء الفروع') }}</h4>
    @if (value(); as rule) {
      <p>
        {{
          t(
            'Check the outcomes proposed by completed branches from top to bottom. Apply the first match once.',
            'تُراجع نتائج الفروع المكتملة من أعلى لأسفل وتُطبق أول نتيجة مطابقة مرة واحدة.'
          )
        }}
      </p>
      @for (row of rule.outcomes; track $index; let i = $index) {
        <fieldset class="space-y-2 rounded border p-2">
          <legend>{{ t('Priority', 'الأولوية') }} {{ i + 1 }}</legend>
          <app-workflow-status-select
            [label]="t('Branch proposes', 'الحالة المقترحة من الفرع')"
            [value]="row.outcome"
            [readonly]="readonly()"
            (valueChange)="patch(i, { outcome: $event })"
          />
          <app-workflow-status-select
            [label]="t('Set Activity status', 'تعيين حالة النشاط')"
            [value]="row.activityStatusCode"
            [readonly]="readonly()"
            (valueChange)="patch(i, { activityStatusCode: $event })"
          />
          @if (!readonly()) {
            <button type="button" class="wf-btn-secondary" [disabled]="i === 0" (click)="raise(i)">
              {{ t('Raise priority', 'رفع الأولوية') }}
            </button>
            <button type="button" class="wf-btn-secondary" (click)="remove(i)">
              {{ t('Remove outcome', 'حذف النتيجة') }}
            </button>
          }
        </fieldset>
      }
      @if (!readonly()) {
        <button type="button" class="wf-btn-secondary" (click)="add()">
          {{ t('Add branch outcome', 'إضافة نتيجة فرع') }}
        </button>
      }
      <label
        >{{ t('When no outcome matches', 'عند عدم تطابق أي نتيجة') }}
        <select
          #fallback
          class="wf-input"
          [disabled]="readonly()"
          [value]="rule.otherwise"
          (change)="fallbackChanged(fallback.value)"
        >
          <option value="Keep">
            {{ t('Keep current Activity status', 'الاحتفاظ بحالة النشاط الحالية') }}
          </option>
          <option value="Set">{{ t('Set an Activity status', 'تعيين حالة للنشاط') }}</option>
        </select></label
      >
      @if (rule.otherwise === 'Set') {
        <app-workflow-status-select
          [label]="t('Fallback Activity status', 'حالة النشاط البديلة')"
          [value]="rule.activityStatusCode"
          [readonly]="readonly()"
          (valueChange)="setFallbackStatus($event)"
        />
      }
      @if (!readonly()) {
        <button type="button" class="wf-btn-secondary" (click)="decisionChange.emit(undefined)">
          {{ t('Remove join rule', 'حذف قاعدة الالتقاء') }}
        </button>
      }
    } @else if (!readonly()) {
      <button
        type="button"
        class="wf-btn-secondary"
        (click)="decisionChange.emit({ outcomes: [], otherwise: 'Keep' })"
      >
        {{ t('Configure join status', 'إعداد حالة الالتقاء') }}
      </button>
    }
  </section>`,
})
export class WorkflowJoinStatusComponent {
  readonly value = input<JoinStatusDecision>();
  readonly readonly = input(false);
  readonly decisionChange = output<JoinStatusDecision | undefined>();
  private locale = inject(LocaleService);
  protected t(en: string, ar: string) {
    return this.locale.isRtl() ? ar : en;
  }
  protected setRows(outcomes: BranchStatusOutcome[]) {
    this.decisionChange.emit({ ...this.value()!, outcomes });
  }
  protected add() {
    this.setRows([...(this.value()?.outcomes ?? []), {}]);
  }
  protected remove(index: number) {
    this.setRows(this.value()!.outcomes.filter((_, i) => i !== index));
  }
  protected patch(index: number, patch: Partial<BranchStatusOutcome>) {
    this.setRows(this.value()!.outcomes.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  }
  protected raise(index: number) {
    const rows = [...this.value()!.outcomes];
    [rows[index - 1], rows[index]] = [rows[index], rows[index - 1]];
    this.setRows(rows);
  }
  protected setFallbackStatus(code?: string) {
    this.decisionChange.emit({ ...this.value()!, activityStatusCode: code });
  }
  protected fallbackChanged(choice: string) {
    this.decisionChange.emit({
      ...this.value()!,
      otherwise: choice === 'Set' ? 'Set' : 'Keep',
      activityStatusCode: undefined,
    });
  }
}
