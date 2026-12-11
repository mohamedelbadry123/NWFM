import { Component, inject, input, model, output } from '@angular/core';
import { DialogModule } from 'primeng/dialog';
import { LocaleService } from '@ops/core/i18n/locale.service';
import { InstanceDetailComponent } from './instance-detail.component';

/**
 * The request details, in the same dialog as the management app's task details: modal,
 * maximizable and draggable, 960px wide and almost full width on small screens.
 */
@Component({
  selector: 'ops-instance-detail-dialog',
  standalone: true,
  imports: [DialogModule, InstanceDetailComponent],
  template: `
    <p-dialog
      [visible]="visible()"
      (visibleChange)="visible.set($event)"
      [header]="locale.t('Request details', 'تفاصيل الطلب')"
      [modal]="true"
      [maximizable]="true"
      [draggable]="true"
      [resizable]="false"
      [style]="{ width: '960px' }"
      [breakpoints]="{ '960px': '95vw' }"
    >
      @if (visible() && instanceId(); as id) {
        <ops-instance-detail
          [instanceId]="id"
          [reference]="reference()"
          [embedded]="true"
          [openForm]="openForm()"
          [workItemId]="workItemId()"
          (changed)="changed.emit()"
        />
      }
    </p-dialog>
  `,
})
export class InstanceDetailDialogComponent {
  protected readonly locale = inject(LocaleService);

  readonly visible = model.required<boolean>();
  readonly instanceId = input<string | null>(null);
  readonly reference = input<string | null>(null);
  /** Open the current step's form straight away (the grid's "Fill form" / "Preview form"). */
  readonly openForm = input<'fill' | 'preview' | null>(null);
  /** The grid row's task: the form opened is this task's, whatever else is current. */
  readonly workItemId = input<string | null>(null);
  /** Something was recorded inside the dialog. */
  readonly changed = output<void>();
}
