import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  inject,
  input,
  signal,
} from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import {
  catchError,
  combineLatest,
  of,
  startWith,
  Subject,
  switchMap,
  type Observable,
} from 'rxjs';
import { MoreInfoGridComponent } from './more-info-grid.component';
import { LocaleService } from '@core/i18n/locale.service';
import { WorkflowWorkItemsService } from '../workflow-work-items.service';
import type { MoreInfoSnapshotField, TaskTypeMoreInfo } from './more-info.models';

@Component({
  selector: 'app-workflow-more-info-snapshot',
  standalone: true,
  imports: [MoreInfoGridComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="wf-card space-y-4 p-5" data-testid="more-info-snapshot">
      @if (result() === 'loading') {
        <p role="status">{{ t('Loading More Info…', 'جار تحميل المعلومات الإضافية…') }}</p>
      } @else if (result() === 'forbidden') {
        <p role="status">
          {{
            t(
              'More Info is unavailable for this task or your access level.',
              'المعلومات الإضافية غير متاحة لهذه المهمة أو لصلاحياتك.'
            )
          }}
        </p>
      } @else if (result() === 'error') {
        <p role="alert">{{ t('Could not load More Info.', 'تعذر تحميل المعلومات الإضافية.') }}</p>
        <button type="button" class="wf-btn-secondary" (click)="retry.next()">
          {{ t('Retry', 'إعادة المحاولة') }}
        </button>
      } @else if (snapshot(); as data) {
        @if ('taskTypeName' in data) {
          <h2 class="text-lg font-semibold" dir="auto">{{ data.taskTypeName }}</h2>
        }
        @if (data.state === 'Unavailable') {
          <p>
            {{
              t(
                'More Info is unavailable for this execution.',
                'المعلومات الإضافية غير متوفرة لهذا التنفيذ.'
              )
            }}
          </p>
        } @else {
          @for (section of data.sections; track section.id) {
            <section class="space-y-2">
              <h3 class="font-semibold" dir="auto">{{ t(section.titleEn, section.titleAr) }}</h3>
              <app-more-info-grid
                [fields]="displayFields(section.fields)"
                [direction]="locale.isRtl() ? 'rtl' : 'ltr'"
              />
            </section>
          } @empty {
            <p>
              {{ t('No More Info fields configured.', 'لم يتم إعداد حقول للمعلومات الإضافية.') }}
            </p>
          }
        }
      }
    </section>
  `,
})
export class WorkflowMoreInfoSnapshotComponent {
  readonly workItemId = input<string>();
  readonly instanceId = input<string>();
  readonly taskTypeExecutionId = input<string>();
  protected readonly locale = inject(LocaleService);
  private readonly tasks = inject(WorkflowWorkItemsService);
  protected readonly retry = new Subject<void>();
  protected readonly result = signal<TaskTypeMoreInfo | 'loading' | 'error' | 'forbidden'>(
    'loading',
  );
  constructor() {
    combineLatest([
      toObservable(this.workItemId),
      toObservable(this.instanceId),
      toObservable(this.taskTypeExecutionId),
      this.retry.pipe(startWith(undefined)),
    ])
      .pipe(
        switchMap(([id, instance, execution]) => {
          const request: Observable<TaskTypeMoreInfo | 'forbidden'> =
            instance && execution
              ? this.tasks.taskTypeMoreInfo(instance, execution)
              : id
                ? this.tasks.taskTypeMoreInfoForWorkItem(id)
                : of('forbidden' as const);
          return request.pipe(
            startWith('loading' as const),
            catchError((err: unknown) =>
              of(
                err instanceof HttpErrorResponse && [403, 404].includes(err.status)
                  ? ('forbidden' as const)
                  : ('error' as const),
              ),
            ),
          );
        }),
        takeUntilDestroyed(inject(DestroyRef)),
      )
      .subscribe((result) => this.result.set(result));
  }
  protected snapshot() {
    const result = this.result();
    return typeof result === 'object' ? result : null;
  }
  protected t(en: string, ar: string) {
    return this.locale.isRtl() ? ar || en : en || ar;
  }
  protected displayFields(fields: MoreInfoSnapshotField[]) {
    return fields.map((f) => ({
      id: f.id,
      label: this.t(f.labelEn, f.labelAr),
      text: this.display(f),
      placement: f.placement,
    }));
  }
  protected display(field: MoreInfoSnapshotField): string {
    switch (field.state) {
      case 'Restricted':
        return this.t('Restricted', 'صلاحية العرض مطلوبة');
      case 'Missing':
        return this.t('Waiting for source data', 'في انتظار بيانات المصدر');
      case 'Unavailable':
        return this.t('Unavailable', 'غير متوفر');
      case 'Available':
        if (field.value === null) return this.t('No value', 'لا توجد قيمة');
        if (typeof field.value === 'boolean')
          return field.value ? this.t('Yes', 'نعم') : this.t('No', 'لا');
        return typeof field.value === 'object'
          ? JSON.stringify(field.value, null, 2)
          : String(field.value);
    }
  }
}
