import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  model,
  signal,
} from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import {
  catchError,
  combineLatest,
  map,
  Observable,
  of,
  startWith,
  Subject,
  switchMap,
} from 'rxjs';
import { ButtonModule } from 'primeng/button';
import { DialogModule } from 'primeng/dialog';
import { MessageModule } from 'primeng/message';
import { Tag } from 'primeng/tag';
import { OperationsApiService } from '@ops/core/api/operations-api.service';
import type { TaskTypeMoreInfo } from '@ops/core/api/operations.models';
import { LocaleService } from '@ops/core/i18n/locale.service';
import { MoreInfoPanelComponent } from './more-info-panel.component';
import { MoreInfoSource, moreInfoLoadFailure, taskTypeStateView } from './task-types';

type Load = TaskTypeMoreInfo[] | 'idle' | 'loading' | 'hidden' | 'error';

/**
 * More Info read live from the operations API, for one task or for a whole field activity:
 * - a task: the Task Type its step runs in (`GET tasks/{workItemId}/more-info`);
 * - a field activity: every Task Type it has started, oldest first (`GET instances/{id}/more-info`).
 * Sections and fields are whatever the published workflow configured; anything the caller may not
 * see reads as unavailable.
 */
@Component({
  selector: 'ops-more-info-dialog',
  standalone: true,
  imports: [DatePipe, DialogModule, ButtonModule, MessageModule, Tag, MoreInfoPanelComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <p-dialog
      [visible]="visible()"
      (visibleChange)="visible.set($event)"
      [header]="header()"
      [modal]="true"
      appendTo="body"
      [draggable]="true"
      [resizable]="false"
      [style]="{ width: '760px' }"
      [breakpoints]="{ '800px': '95vw' }"
    >
      <div data-testid="more-info-dialog">
        @let result = load();
        @if (result === 'loading' || result === 'idle') {
          <p role="status" class="text-sm text-[var(--p-text-muted-color)]">
            <i class="pi pi-spin pi-spinner me-1"></i>
            {{ t('Loading More Info…', 'جار تحميل المعلومات الإضافية…') }}
          </p>
        } @else if (result === 'hidden') {
          <p role="status" class="text-sm text-[var(--p-text-muted-color)]">
            {{
              t(
                'More Info is unavailable here or for your access level.',
                'المعلومات الإضافية غير متاحة هنا أو لصلاحياتك.'
              )
            }}
          </p>
        } @else if (result === 'error') {
          <div class="flex flex-col items-start gap-2">
            <p-message
              severity="error"
              [text]="t('More Info could not be loaded.', 'تعذر تحميل المعلومات الإضافية.')"
            />
            <p-button
              [label]="t('Retry', 'إعادة المحاولة')"
              icon="pi pi-refresh"
              severity="secondary"
              size="small"
              (onClick)="retry.next()"
            />
          </div>
        } @else {
          <div class="flex flex-col gap-3">
            @for (info of result; track info.taskTypeExecutionId) {
              <article data-testid="more-info-task-type">
                <div class="mb-2 flex flex-wrap items-center gap-2">
                  <i class="pi pi-briefcase text-[var(--p-primary-color)]"></i>
                  <span class="font-semibold" dir="auto">{{ info.taskTypeName }}</span>
                  @let state = stateView(info.state);
                  <p-tag [value]="state.label" [severity]="state.severity" />
                  <span class="ms-auto text-xs text-[var(--p-text-muted-color)]">
                    {{ info.startedAt | date: 'yyyy-MM-dd HH:mm' }}
                    @if (info.endedAt) {
                      → {{ info.endedAt | date: 'yyyy-MM-dd HH:mm' }}
                    }
                  </span>
                </div>
                <div
                  class="rounded-lg border border-[var(--app-border)] bg-[var(--app-surface-alt)] p-3"
                >
                  <ops-more-info-panel [info]="info" />
                </div>
              </article>
            } @empty {
              <p class="text-sm text-[var(--p-text-muted-color)]">
                {{
                  t(
                    'No task type has started in this field activity yet.',
                    'لم يبدأ أي نوع مهمة في هذا النشاط الميداني بعد.'
                  )
                }}
              </p>
            }
          </div>
        }
      </div>
    </p-dialog>
  `,
})
export class MoreInfoDialogComponent {
  private readonly api = inject(OperationsApiService);
  private readonly locale = inject(LocaleService);

  readonly visible = model(false);
  /** What to read: one task, or a whole field activity. */
  readonly source = input<MoreInfoSource | null>(null);
  /** Shown after "More Info" in the header: the step name or the request reference. */
  readonly subject = input<string | null>(null);

  protected readonly retry = new Subject<void>();
  protected readonly load = signal<Load>('idle');

  protected readonly header = computed(() => {
    const title = this.t('More Info', 'معلومات إضافية');
    const subject = this.subject();
    return subject ? `${title} · ${subject}` : title;
  });

  constructor() {
    const target = computed(() => (this.visible() ? this.source() : null));
    combineLatest([toObservable(target), this.retry.pipe(startWith(undefined))])
      .pipe(
        switchMap(([source]) =>
          source
            ? this.read(source).pipe(
                startWith<Load>('loading'),
                catchError((e: unknown) => of<Load>(moreInfoLoadFailure(e))),
              )
            : of<Load>('idle'),
        ),
        takeUntilDestroyed(),
      )
      .subscribe((result) => this.load.set(result));
  }

  private read(source: MoreInfoSource): Observable<Load> {
    return source.kind === 'task'
      ? this.api.taskMoreInfo(source.workItemId).pipe(map((info): Load => [info]))
      : this.api.instanceMoreInfo(source.instanceId);
  }

  protected t(en: string, ar: string): string {
    return this.locale.t(en, ar);
  }

  protected stateView(state: TaskTypeMoreInfo['state']) {
    return taskTypeStateView(state, this.locale.locale());
  }
}
