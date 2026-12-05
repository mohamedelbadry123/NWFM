import { describe, expect, it, type Mock, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { Subject } from 'rxjs';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';

import { LookupsComponent } from './lookups.component';
import { AuthStore } from '../../core/auth/auth.store';
import { ADMINISTRATOR_ROLE, PERMISSIONS } from '../../core/auth/permissions';
import { LookupItem, LookupsService } from '../../core/lookups/lookups.service';

/**
 * Lookups holds the org lookups and, since the menu was trimmed, the task types, C2M action mappings
 * and field catalog. Each tab shows only to someone who may use it, and the old addresses of the
 * moved screens land on their tab through `?tab=`.
 */
describe('LookupsComponent tabs', () => {
  function create(options: { permissions?: string[]; roles?: string[]; tab?: string | null }) {
    const permissions = options.permissions ?? [];

    TestBed.overrideComponent(LookupsComponent, { set: { template: '', imports: [] } });
    TestBed.configureTestingModule({
      imports: [LookupsComponent, TranslateModule.forRoot()],
      providers: [
        {
          provide: AuthStore,
          useValue: {
            roles: signal(options.roles ?? []),
            hasAnyPermission: (...wanted: string[]) => wanted.some((p) => permissions.includes(p)),
          },
        },
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: { queryParamMap: convertToParamMap(options.tab ? { tab: options.tab } : {}) },
          },
        },
        { provide: Router, useValue: { navigate: vi.fn().mockResolvedValue(true) } },
        { provide: LookupsService, useValue: { list: vi.fn() } },
      ],
    });

    const fixture = TestBed.createComponent(LookupsComponent);
    fixture.componentInstance.ngOnInit();
    return fixture.componentInstance as unknown as {
      visibleTabs: () => {
        key: string;
      }[];
      activeKey: () => string;
      load: () => void;
      items: () => LookupItem[];
      onTabChange: (value: string) => void;
      currentTab: () => {
        type: string;
        parentType?: string;
      };
    };
  }

  it('shows a task-type manager only the task tabs', () => {
    const page = create({ permissions: [PERMISSIONS.manageTaskTypes] });

    expect(page.visibleTabs().map((t) => t.key)).toEqual(['task-types', 'c2m-actions']);
    expect(page.activeKey()).toBe('task-types');
  });

  it('shows a form viewer only the field catalog', () => {
    const page = create({ permissions: [PERMISSIONS.viewForms] });

    expect(page.visibleTabs().map((t) => t.key)).toEqual(['field-catalog']);
  });

  it('shows an administrator every tab, org lookups first', () => {
    const page = create({ roles: [ADMINISTRATOR_ROLE] });

    const keys = page.visibleTabs().map((t) => t.key);
    expect(keys[0]).toBe('departments');
    expect(keys).toContain('task-types');
    expect(keys).toContain('c2m-actions');
    expect(keys).toContain('field-catalog');
  });

  it('opens the tab an old address asked for', () => {
    expect(create({ roles: [ADMINISTRATOR_ROLE], tab: 'c2m-actions' }).activeKey()).toBe(
      'c2m-actions',
    );
  });

  it('keeps activity types available with no department parent', () => {
    const page = create({ permissions: [PERMISSIONS.manageLookups], tab: 'field-activity-types' });

    expect(page.activeKey()).toBe('field-activity-types');
    expect(page.currentTab().type).toBe('FieldActivityType');
    expect(page.currentTab().parentType).toBeUndefined();
    expect(page.visibleTabs().map((tab) => tab.key)).not.toContain('task-types');
  });

  it.each([
    ['activity-statuses', 'ActivityStatus'],
    ['task-type-statuses', 'TaskTypeStatus'],
    ['step-statuses', 'StepStatus'],
  ])('opens the independent %s lookup for a lookup manager', (key, type) => {
    const page = create({ permissions: [PERMISSIONS.manageLookups], tab: key });

    expect(page.activeKey()).toBe(key);
    expect(page.currentTab().type).toBe(type);
    expect(page.currentTab().parentType).toBeUndefined();
  });

  it('cancels an old status list request when the user changes categories', () => {
    const page = create({ permissions: [PERMISSIONS.manageLookups], tab: 'activity-statuses' });
    const old = new Subject<never>();
    vi.mocked(TestBed.inject(LookupsService).list).mockReturnValue(old);
    page.load();
    expect(old.observed).toBe(true);
    page.onTabChange('step-statuses');
    expect(old.observed).toBe(false);
    expect(page.items()).toEqual([]);
  });

  it('lists activity sources as a lookup of their own', () => {
    const page = create({ permissions: [PERMISSIONS.manageLookups], tab: 'activity-sources' });

    expect(page.activeKey()).toBe('activity-sources');
    expect(page.currentTab().type).toBe('ActivitySource');
  });

  it('falls back to the first tab it may show when the asked-for one is not allowed', () => {
    expect(create({ permissions: [PERMISSIONS.viewForms], tab: 'task-types' }).activeKey()).toBe(
      'field-catalog',
    );
  });

  it('keeps the chosen tab in the address', () => {
    const page = create({ roles: [ADMINISTRATOR_ROLE] });
    page.onTabChange('field-catalog');

    const router = TestBed.inject(Router) as unknown as {
      navigate: Mock;
    };
    expect(page.activeKey()).toBe('field-catalog');
    expect(vi.mocked(router.navigate).mock.lastCall?.[1]).toEqual(
      expect.objectContaining({ queryParams: { tab: 'field-catalog' }, replaceUrl: true }),
    );
  });
});
