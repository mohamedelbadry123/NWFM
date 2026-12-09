import {
  Component,
  computed,
  effect,
  inject,
  input,
  model,
  output,
  signal,
  untracked,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { PrimeTemplate } from 'primeng/api';
import { ButtonModule } from 'primeng/button';
import { DialogModule } from 'primeng/dialog';
import { MessageModule } from 'primeng/message';
import { Select } from 'primeng/select';
import { Textarea } from 'primeng/textarea';
import { OperationsApiService, apiErrorMessage } from '@ops/core/api/operations-api.service';
import { BulkTaskResult, OperationsEligibleTeam } from '@ops/core/api/operations.models';
import { LocaleService } from '@ops/core/i18n/locale.service';
import { newRequestId } from './task-display';

/**
 * Hands one step, or a selection of tasks, to a field team, like the management app's "Assign task"
 * dialog. Only teams whose territory covers every task's request location and step department and
 * activity type are offered, least busy first; the server checks the same rule again for each task.
 */
@Component({
  selector: 'ops-assign-team-dialog',
  standalone: true,
  imports: [
    FormsModule,
    PrimeTemplate,
    DialogModule,
    ButtonModule,
    MessageModule,
    Select,
    Textarea,
  ],
  template: `
    <p-dialog
      [visible]="visible()"
      (visibleChange)="visible.set($event)"
      [header]="header()"
      [modal]="true"
      appendTo="body"
      [draggable]="true"
      [resizable]="false"
      [style]="{ width: '560px' }"
      [breakpoints]="{ '600px': '95vw' }"
    >
      <div class="flex flex-col gap-3">
        <label for="assign-team" class="text-sm font-medium">
          {{ t('Field team', 'الفريق الميداني') }} <span class="text-red-500">*</span>
        </label>
        <p-select
          inputId="assign-team"
          [options]="options()"
          optionLabel="label"
          optionValue="value"
          [filter]="options().length > 8"
          filterBy="label"
          [loading]="loading()"
          [(ngModel)]="teamId"
          [placeholder]="t('Select a team', 'اختر فريقاً')"
          [emptyMessage]="emptyMessage()"
          appendTo="body"
          styleClass="w-full"
        >
          <ng-template #item let-option>
            <div class="flex w-full items-center justify-between gap-3">
              <span>{{ option.label }}</span>
              <span class="app-badge app-badge--neutral">
                {{ option.load }} {{ t('open', 'مفتوحة') }}
              </span>
            </div>
          </ng-template>
        </p-select>
        @if (bulk() && !loading() && !error() && !teams().length) {
          <p-message severity="warn" styleClass="w-full">
            {{ emptyMessage() }}
          </p-message>
        } @else {
          <small class="text-[var(--p-text-muted-color)]">
            {{
              bulk()
                ? t(
                    'Teams whose territory covers every selected task, its department and activity type.',
                    'الفرق التي تغطي منطقتها كل المهام المختارة وإداراتها وأنواع نشاطها.'
                  )
                : t(
                    'Teams whose territory covers this request, its department and activity type.',
                    'الفرق التي تغطي منطقتها هذا الطلب وإدارته ونوع نشاطه.'
                  )
            }}
          </small>
        }
        <label for="assign-comment" class="text-sm font-medium">{{ t('Comment', 'تعليق') }}</label>
        <textarea
          pTextarea
          id="assign-comment"
          rows="2"
          maxlength="4000"
          class="w-full"
          [(ngModel)]="comment"
        ></textarea>
        @if (error()) {
          <p-message severity="error" [text]="error()" styleClass="w-full" />
        }
      </div>
      <ng-template pTemplate="footer">
        <p-button
          [label]="t('Cancel', 'إلغاء')"
          severity="secondary"
          [text]="true"
          [disabled]="busy()"
          (onClick)="visible.set(false)"
        />
        <p-button
          [label]="t('Assign', 'إسناد')"
          icon="pi pi-users"
          [loading]="busy()"
          [disabled]="busy() || !teamId"
          (onClick)="assign()"
        />
      </ng-template>
    </p-dialog>
  `,
})
export class AssignTeamDialogComponent {
  protected readonly locale = inject(LocaleService);
  private readonly api = inject(OperationsApiService);

  readonly visible = model.required<boolean>();
  /** One task (its step name shows in the header)... */
  readonly workItemId = input<string | null>(null);
  readonly stepName = input<string | null>(null);
  /** ...or several, chosen in a grid: only teams valid for all of them are offered. */
  readonly workItemIds = input<string[]>([]);
  /** What happened to each task; a bulk assignment may succeed for some tasks only. */
  readonly assigned = output<BulkTaskResult[]>();

  protected readonly ids = computed(() => {
    const many = this.workItemIds();
    const one = this.workItemId();
    return many.length ? many : one ? [one] : [];
  });
  protected readonly bulk = computed(() => this.ids().length > 1);
  protected readonly teams = signal<OperationsEligibleTeam[]>([]);
  protected readonly loading = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected teamId: string | null = null;
  protected comment = '';
  /** One key per task per opening: resubmitting after a lost response replays what already applied. */
  private requestIds = new Map<string, string>();

  protected readonly header = computed(() => {
    const title = this.t('Assign to team', 'إسناد إلى فريق');
    if (this.bulk()) return `${title} — ${this.ids().length} ${this.t('tasks', 'مهام')}`;
    return this.stepName() ? `${title} — ${this.stepName()}` : title;
  });

  protected readonly emptyMessage = computed(() =>
    this.bulk()
      ? this.t(
          `No field team covers all ${this.ids().length} selected tasks. Narrow the selection (for example by area or activity type) and try again.`,
          `لا يوجد فريق ميداني يغطي كل المهام المختارة (${this.ids().length}). ضيّق الاختيار (مثلاً حسب المنطقة أو نوع النشاط) ثم أعد المحاولة.`,
        )
      : this.t('No team covers this request and step.', 'لا يوجد فريق يغطي هذا الطلب وهذه الخطوة.'),
  );

  protected readonly options = computed(() =>
    this.teams().map((team) => ({
      label: team.mobile ? `${team.name} · ${team.mobile}` : team.name,
      value: team.id,
      load: team.openTasks,
    })),
  );

  constructor() {
    effect(() => {
      const ids = this.ids();
      if (!this.visible() || !ids.length) return;
      untracked(() => this.load(ids));
    });
  }

  protected t(en: string, ar: string): string {
    return this.locale.t(en, ar);
  }

  protected assign(): void {
    const ids = this.ids();
    const teamId = this.teamId;
    if (!ids.length || !teamId || this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    const failed = (e: unknown) => {
      this.busy.set(false);
      this.error.set(
        apiErrorMessage(e, this.t('The task could not be assigned.', 'تعذر إسناد المهمة.')),
      );
    };
    if (ids.length === 1) {
      const id = ids[0]!;
      this.api.assignTeam(id, this.requestIdOf(id), teamId, this.comment).subscribe({
        next: () => this.done([{ workItemId: id, succeeded: true, error: null }]),
        error: failed,
      });
      return;
    }
    const items = ids.map((workItemId) => ({
      workItemId,
      requestId: this.requestIdOf(workItemId),
    }));
    this.api.assignTeamBulk(items, teamId, this.comment).subscribe({
      next: (results) => this.done(results),
      error: failed,
    });
  }

  private done(results: BulkTaskResult[]): void {
    this.busy.set(false);
    this.visible.set(false);
    this.assigned.emit(results);
  }

  private requestIdOf(workItemId: string): string {
    let id = this.requestIds.get(workItemId);
    if (!id) this.requestIds.set(workItemId, (id = newRequestId()));
    return id;
  }

  private load(ids: string[]): void {
    this.teamId = null;
    this.comment = '';
    this.error.set('');
    this.requestIds = new Map();
    this.teams.set([]);
    this.loading.set(true);
    const request =
      ids.length === 1 ? this.api.eligibleTeams(ids[0]!) : this.api.eligibleTeamsFor(ids);
    request.subscribe({
      next: (teams) => {
        this.teams.set(teams);
        this.loading.set(false);
      },
      error: (e) => {
        this.loading.set(false);
        this.teams.set([]);
        this.error.set(
          apiErrorMessage(e, this.t('Teams could not be loaded.', 'تعذر تحميل الفرق.')),
        );
      },
    });
  }
}
