import { CdkDrag, CdkDragDrop, CdkDropList, moveItemInArray } from '@angular/cdk/drag-drop';
import {
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Observable, Subscription } from 'rxjs';
import { MenuItem, PrimeTemplate } from 'primeng/api';
import { ButtonModule } from 'primeng/button';
import { DialogModule } from 'primeng/dialog';
import { InputText } from 'primeng/inputtext';
import { Menu } from 'primeng/menu';
import { MessageModule } from 'primeng/message';
import { OperationsApiService, apiErrorMessage } from '@ops/core/api/operations-api.service';
import { SavedView, SavedViewPage } from '@ops/core/api/operations.models';
import { LocaleService } from '@ops/core/i18n/locale.service';
import { ToastService } from '@ops/core/notifications/toast.service';
import { compactFilter, sameFilter } from './view-filter';

/** Tabs saved per account and grid, as the server allows. */
export const MAX_SAVED_VIEWS = 20;
/** The grids' row limit; a count at it means "at least". */
const COUNT_CAP = 500;

type NameDialog = { mode: 'create' | 'rename'; view: SavedView<unknown> | null } | null;

/**
 * The tab strip above an operations grid: a fixed "All" tab, then the operator's own saved tabs, each a name over
 * the grid's filters with a count of what it selects. Picking a tab applies its filters; changing them marks the
 * tab modified and offers to update it or save the change as a new tab. Tabs can be renamed, deleted and dragged.
 */
@Component({
  selector: 'ops-saved-view-tabs',
  standalone: true,
  imports: [
    FormsModule,
    PrimeTemplate,
    CdkDropList,
    CdkDrag,
    ButtonModule,
    DialogModule,
    InputText,
    Menu,
    MessageModule,
  ],
  template: `
    <div class="mb-3 flex flex-wrap items-end gap-2 border-b border-[var(--app-border)]">
      <div class="flex min-w-0 flex-1 items-end gap-1 overflow-x-auto" role="tablist">
        <button
          type="button"
          role="tab"
          class="view-tab"
          [class.view-tab--active]="activeId() === null"
          [attr.aria-selected]="activeId() === null"
          (click)="selectAll()"
        >
          <i class="pi pi-list text-xs"></i>
          <span>{{ allLabel() }}</span>
          <span class="view-tab__count">{{ countText(0) }}</span>
        </button>

        <div
          cdkDropList
          cdkDropListOrientation="horizontal"
          [cdkDropListData]="views()"
          (cdkDropListDropped)="dropped($event)"
          class="flex items-end gap-1"
        >
          @for (view of views(); track view.id; let i = $index) {
            <button
              type="button"
              role="tab"
              cdkDrag
              [cdkDragData]="view"
              class="view-tab"
              [class.view-tab--active]="activeId() === view.id"
              [attr.aria-selected]="activeId() === view.id"
              [attr.title]="t('Drag to reorder', 'اسحب لإعادة الترتيب')"
              (click)="select(view)"
            >
              <span class="max-w-48 truncate">{{ name(view) }}</span>
              @if (activeId() === view.id && modified()) {
                <span
                  class="h-2 w-2 rounded-full bg-amber-500"
                  [attr.title]="t('Filters changed', 'تم تغيير المرشحات')"
                ></span>
              }
              <span class="view-tab__count">{{ countText(i + 1) }}</span>
              @if (activeId() === view.id) {
                <span
                  role="button"
                  tabindex="0"
                  class="pi pi-ellipsis-v view-tab__menu"
                  [attr.aria-label]="t('Tab actions', 'إجراءات التبويب')"
                  (click)="openMenu($event, view)"
                  (keydown.enter)="openMenu($event, view)"
                ></span>
              }
            </button>
          }
        </div>
      </div>

      <div class="flex shrink-0 items-center gap-1 pb-1">
        @if (active() && modified()) {
          <p-button
            [label]="t('Update tab', 'تحديث التبويب')"
            icon="pi pi-save"
            size="small"
            [loading]="busy()"
            (onClick)="updateActive()"
          />
        }
        <p-button
          [label]="
            active() && modified()
              ? t('Save as new tab', 'حفظ كتبويب جديد')
              : t('Save as tab', 'حفظ كتبويب')
          "
          icon="pi pi-plus"
          size="small"
          severity="secondary"
          [outlined]="true"
          [disabled]="views().length >= max"
          [attr.title]="
            views().length >= max
              ? t('You can save up to 20 tabs here.', 'يمكنك حفظ 20 تبويباً كحد أقصى هنا.')
              : null
          "
          (onClick)="openName('create', null)"
        />
      </div>
    </div>

    <p-menu #tabMenu [model]="menuItems" [popup]="true" appendTo="body" />

    <p-dialog
      [visible]="!!nameDialog()"
      (visibleChange)="!$event && nameDialog.set(null)"
      [header]="
        nameDialog()?.mode === 'rename'
          ? t('Rename tab', 'إعادة تسمية التبويب')
          : t('Save as tab', 'حفظ كتبويب')
      "
      [modal]="true"
      [style]="{ width: '440px' }"
      [breakpoints]="{ '520px': '95vw' }"
    >
      <div class="flex flex-col gap-3">
        @if (nameDialog()?.mode === 'create') {
          <p class="text-sm text-[var(--p-text-muted-color)]">
            {{
              t('The tab keeps the filters shown now.', 'يحتفظ التبويب بالمرشحات المعروضة الآن.')
            }}
          </p>
        }
        <label class="flex flex-col gap-1 text-sm">
          <span>{{ t('Name (English)', 'الاسم (بالإنجليزية)') }} *</span>
          <input
            pInputText
            dir="ltr"
            maxlength="60"
            [(ngModel)]="nameEn"
            (keyup.enter)="saveName()"
          />
        </label>
        <label class="flex flex-col gap-1 text-sm">
          <span>{{ t('Name (Arabic)', 'الاسم (بالعربية)') }}</span>
          <input
            pInputText
            dir="rtl"
            maxlength="60"
            [(ngModel)]="nameAr"
            (keyup.enter)="saveName()"
          />
        </label>
        @if (dialogError()) {
          <p-message severity="error" [text]="dialogError()" styleClass="w-full" />
        }
      </div>
      <ng-template pTemplate="footer">
        <p-button
          [label]="t('Cancel', 'إلغاء')"
          severity="secondary"
          [text]="true"
          (onClick)="nameDialog.set(null)"
        />
        <p-button
          [label]="t('Save', 'حفظ')"
          icon="pi pi-check"
          [loading]="busy()"
          [disabled]="!nameEn.trim()"
          (onClick)="saveName()"
        />
      </ng-template>
    </p-dialog>

    <p-dialog
      [visible]="!!deleting()"
      (visibleChange)="!$event && deleting.set(null)"
      [header]="t('Delete tab', 'حذف التبويب')"
      [modal]="true"
      [style]="{ width: '400px' }"
      [breakpoints]="{ '480px': '95vw' }"
    >
      <p class="text-sm">
        {{ t('Delete the tab', 'هل تريد حذف التبويب') }}
        <strong>{{ deleting() ? name(deleting()!) : '' }}</strong
        >{{ t('? Its filters are not kept.', '؟ لن يتم الاحتفاظ بمرشحاته.') }}
      </p>
      <ng-template pTemplate="footer">
        <p-button
          [label]="t('Cancel', 'إلغاء')"
          severity="secondary"
          [text]="true"
          (onClick)="deleting.set(null)"
        />
        <p-button
          [label]="t('Delete', 'حذف')"
          icon="pi pi-trash"
          severity="danger"
          [loading]="busy()"
          (onClick)="confirmDelete()"
        />
      </ng-template>
    </p-dialog>
  `,
  styles: `
    .view-tab {
      display: inline-flex;
      align-items: center;
      gap: 0.4rem;
      padding: 0.55rem 0.85rem;
      border-bottom: 2px solid transparent;
      font-size: 0.875rem;
      font-weight: 500;
      color: var(--p-text-muted-color);
      white-space: nowrap;
      cursor: pointer;
      background: transparent;
    }
    .view-tab:hover {
      color: var(--p-text-color);
    }
    .view-tab--active {
      color: var(--p-primary-color);
      border-bottom-color: var(--p-primary-color);
    }
    .view-tab__count {
      min-width: 1.5rem;
      padding: 0 0.4rem;
      border-radius: 999px;
      font-size: 0.7rem;
      line-height: 1.2rem;
      text-align: center;
      background: var(--app-surface-alt, rgba(0, 0, 0, 0.06));
      color: var(--p-text-color);
    }
    .view-tab__menu {
      font-size: 0.75rem;
      padding: 0.15rem;
      border-radius: 4px;
    }
    .view-tab__menu:hover {
      background: var(--app-surface-alt, rgba(0, 0, 0, 0.06));
    }
    .cdk-drag-preview {
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
      background: var(--p-content-background);
    }
    .cdk-drag-placeholder {
      opacity: 0.35;
    }
  `,
})
export class SavedViewTabsComponent<F extends object> {
  private readonly api = inject(OperationsApiService);
  private readonly locale = inject(LocaleService);
  private readonly toast = inject(ToastService);

  /** Which grid the tabs belong to. */
  readonly page = input.required<SavedViewPage>();
  /** The filters the grid applies now. */
  readonly current = input.required<F>();
  /** The "All" tab's filters. */
  readonly defaultFilter = input.required<F>();
  readonly allLabel = input.required<string>();
  /** Counts what each filter selects, in order. */
  readonly counter = input.required<(filters: F[]) => Observable<number[]>>();
  /** Bumped by the grid on every reload, so the counts follow the data. */
  readonly refreshKey = input(0);

  /** A tab was picked: the grid should show these filters. */
  readonly apply = output<F>();

  protected readonly max = MAX_SAVED_VIEWS;
  protected readonly views = signal<SavedView<F>[]>([]);
  protected readonly activeId = signal<string | null>(null);
  protected readonly counts = signal<(number | null)[]>([]);
  protected readonly busy = signal(false);
  protected readonly nameDialog = signal<NameDialog>(null);
  protected readonly dialogError = signal('');
  protected readonly deleting = signal<SavedView<F> | null>(null);
  protected nameEn = '';
  protected nameAr = '';
  protected menuItems: MenuItem[] = [];
  private readonly tabMenu = viewChild<Menu>('tabMenu');
  private countsSub?: Subscription;

  protected readonly active = computed(
    () => this.views().find((v) => v.id === this.activeId()) ?? null,
  );
  protected readonly modified = computed(() => {
    const active = this.active();
    return !!active && !sameFilter(active.filter, this.current());
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => this.countsSub?.unsubscribe());
    effect(() => {
      const page = this.page();
      untracked(() => this.load(page));
    });
    effect(() => {
      this.refreshKey();
      this.views();
      untracked(() => this.loadCounts());
    });
  }

  protected t(en: string, ar: string): string {
    return this.locale.t(en, ar);
  }

  protected name(view: SavedView<unknown>): string {
    return this.locale.locale() === 'ar' && view.nameAr ? view.nameAr : view.nameEn;
  }

  protected countText(index: number): string {
    const count = this.counts()[index];
    if (count === null || count === undefined) return '…';
    return count >= COUNT_CAP ? `${COUNT_CAP}+` : String(count);
  }

  protected selectAll(): void {
    this.activeId.set(null);
    this.apply.emit(this.defaultFilter());
  }

  protected select(view: SavedView<F>): void {
    this.activeId.set(view.id);
    this.apply.emit({ ...this.defaultFilter(), ...view.filter });
  }

  protected openMenu(event: Event, view: SavedView<F>): void {
    event.stopPropagation();
    this.menuItems = [
      {
        label: this.t('Rename', 'إعادة التسمية'),
        icon: 'pi pi-pencil',
        command: () => this.openName('rename', view),
      },
      {
        label: this.t('Update with current filters', 'التحديث بالمرشحات الحالية'),
        icon: 'pi pi-save',
        disabled: !this.modified(),
        command: () => this.updateActive(),
      },
      { separator: true },
      {
        label: this.t('Delete', 'حذف'),
        icon: 'pi pi-trash',
        styleClass: 'text-red-600',
        command: () => this.deleting.set(view),
      },
    ];
    this.tabMenu()?.toggle(event);
  }

  protected openName(mode: 'create' | 'rename', view: SavedView<F> | null): void {
    this.nameEn = view?.nameEn ?? '';
    this.nameAr = view?.nameAr ?? '';
    this.dialogError.set('');
    this.nameDialog.set({ mode, view });
  }

  protected saveName(): void {
    const dialog = this.nameDialog();
    const nameEn = this.nameEn.trim();
    const nameAr = this.nameAr.trim() || null;
    if (!dialog || !nameEn || this.busy()) return;
    this.busy.set(true);
    this.dialogError.set('');
    if (dialog.mode === 'rename' && dialog.view) {
      const id = dialog.view.id;
      this.api.renameView(id, nameEn, nameAr).subscribe({
        next: () => {
          this.views.update((list) =>
            list.map((v) => (v.id === id ? { ...v, nameEn, nameAr } : v)),
          );
          this.finish(this.t('Tab renamed.', 'تمت إعادة تسمية التبويب.'));
        },
        error: (e) =>
          this.fail(e, this.t('The tab could not be renamed.', 'تعذرت إعادة تسمية التبويب.')),
      });
      return;
    }
    this.api.createView<F>(this.page(), nameEn, nameAr, compactFilter(this.current())).subscribe({
      next: (view) => {
        this.views.update((list) => [...list, view]);
        this.activeId.set(view.id);
        this.finish(this.t('Tab saved.', 'تم حفظ التبويب.'));
      },
      error: (e) => this.fail(e, this.t('The tab could not be saved.', 'تعذر حفظ التبويب.')),
    });
  }

  protected updateActive(): void {
    const active = this.active();
    if (!active || this.busy()) return;
    const filter = compactFilter(this.current());
    this.busy.set(true);
    this.api.updateViewFilter(active.id, filter).subscribe({
      next: () => {
        this.views.update((list) => list.map((v) => (v.id === active.id ? { ...v, filter } : v)));
        this.busy.set(false);
        this.toast.success(this.t('Tab updated.', 'تم تحديث التبويب.'));
      },
      error: (e) => {
        this.busy.set(false);
        this.toast.error(
          apiErrorMessage(e, this.t('The tab could not be updated.', 'تعذر تحديث التبويب.')),
        );
      },
    });
  }

  protected confirmDelete(): void {
    const view = this.deleting();
    if (!view || this.busy()) return;
    this.busy.set(true);
    this.api.deleteView(view.id).subscribe({
      next: () => {
        this.busy.set(false);
        this.deleting.set(null);
        this.views.update((list) => list.filter((v) => v.id !== view.id));
        if (this.activeId() === view.id) this.selectAll();
        this.toast.success(this.t('Tab deleted.', 'تم حذف التبويب.'));
      },
      error: (e) => {
        this.busy.set(false);
        this.toast.error(
          apiErrorMessage(e, this.t('The tab could not be deleted.', 'تعذر حذف التبويب.')),
        );
      },
    });
  }

  protected dropped(event: CdkDragDrop<SavedView<F>[]>): void {
    if (event.previousIndex === event.currentIndex) return;
    const before = this.views();
    const after = [...before];
    moveItemInArray(after, event.previousIndex, event.currentIndex);
    this.views.set(after);
    this.api
      .reorderViews(
        this.page(),
        after.map((v) => v.id),
      )
      .subscribe({
        error: (e) => {
          this.views.set(before);
          this.toast.error(
            apiErrorMessage(
              e,
              this.t('The new order could not be saved.', 'تعذر حفظ الترتيب الجديد.'),
            ),
          );
        },
      });
  }

  private finish(message: string): void {
    this.busy.set(false);
    this.nameDialog.set(null);
    this.toast.success(message);
  }

  private fail(error: unknown, fallback: string): void {
    this.busy.set(false);
    this.dialogError.set(apiErrorMessage(error, fallback));
  }

  private load(page: SavedViewPage): void {
    this.api.savedViews<F>(page).subscribe({
      next: (views) => this.views.set(views),
      error: () => this.views.set([]),
    });
  }

  private loadCounts(): void {
    const filters = [
      this.defaultFilter(),
      ...this.views().map((v) => ({ ...this.defaultFilter(), ...v.filter })),
    ];
    this.countsSub?.unsubscribe();
    this.counts.set(filters.map(() => null));
    this.countsSub = this.counter()(filters).subscribe({
      next: (counts) => this.counts.set(counts),
      error: () => this.counts.set([]),
    });
  }
}
