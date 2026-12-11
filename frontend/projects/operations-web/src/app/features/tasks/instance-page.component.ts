import { Component, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { LocaleService } from '@ops/core/i18n/locale.service';
import { InstanceDetailComponent } from './instance-detail.component';

/** A request's details on their own page, for links and for the full-page view of the dialog. */
@Component({
  selector: 'ops-instance-page',
  standalone: true,
  imports: [RouterLink, InstanceDetailComponent],
  template: `
    <div class="space-y-4 p-5 sm:p-6">
      <a
        routerLink="/field-activities"
        class="text-sm font-medium text-primary hover:text-primary-400"
        ><i class="pi pi-arrow-left me-1 text-xs rtl:rotate-180"></i
        >{{ locale.t('Back to field activities', 'العودة إلى الأنشطة الميدانية') }}</a
      >
      <div class="card p-4 sm:p-5">
        <ops-instance-detail
          [instanceId]="instanceId()"
          [taskTypeExecutionId]="executionId() ?? null"
        />
      </div>
    </div>
  `,
})
export class InstancePageComponent {
  protected readonly locale = inject(LocaleService);

  /** Bound from the `instances/:instanceId` route. */
  readonly instanceId = input.required<string>();
  /** Bound from `instances/:instanceId/task-types/:executionId`: that Task Type visit on its own. */
  readonly executionId = input<string | undefined>(undefined);
}
