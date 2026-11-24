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
import { OperationsEligibleTeam } from '@ops/core/api/operations.models';
import { LocaleService } from '@ops/core/i18n/locale.service';
import { newRequestId } from './task-display';

/**
 * Hands a step to a field team, like the management app's "Assign task" dialog. Only teams whose
 * territory covers the request's location and the step's department and activity type are offered,
 * least busy first; the server checks the same rule again.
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
      [header]="t('Assign to team', 'إسناد إلى فريق') + (stepName() ? ' — ' + stepName() : '')"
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
          [emptyMessage]="
            t('No team covers this request and step.', 'لا يوجد فريق يغطي هذا الطلب وهذه الخطوة.')
          "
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
        <small class="text-[var(--p-text-muted-color)]">
          {{
            t(
              'Teams whose territory covers this request, its department and activity type.',
              'الفرق التي تغطي منطقتها هذا الطلب وإدارته ونوع نشاطه.'
            )
          }}
        </small>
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
  readonly workItemId = input<string | null>(null);
  readonly stepName = input<string | null>(null);
  readonly assigned = output<void>();

  private readonly teams = signal<OperationsEligibleTeam[]>([]);
  protected readonly loading = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected teamId: string | null = null;
  protected comment = '';
  private requestId = newRequestId();

  protected readonly options = computed(() =>
    this.teams().map((team) => ({
      label: team.mobile ? `${team.name} · ${team.mobile}` : team.name,
      value: team.id,
      load: team.openTasks,
    })),
  );

  constructor() {
    effect(() => {
      const id = this.workItemId();
      if (!this.visible() || !id) return;
      untracked(() => this.load(id));
    });
  }

  protected t(en: string, ar: string): string {
    return this.locale.t(en, ar);
  }

  protected assign(): void {
    const id = this.workItemId();
    if (!id || !this.teamId || this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    this.api.assignTeam(id, this.requestId, this.teamId, this.comment).subscribe({
      next: () => {
        this.busy.set(false);
        this.visible.set(false);
        this.assigned.emit();
      },
      error: (e) => {
        this.busy.set(false);
        this.error.set(
          apiErrorMessage(e, this.t('The task could not be assigned.', 'تعذر إسناد المهمة.')),
        );
      },
    });
  }

  private load(id: string): void {
    this.teamId = null;
    this.comment = '';
    this.error.set('');
    this.requestId = newRequestId();
    this.loading.set(true);
    this.api.eligibleTeams(id).subscribe({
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
