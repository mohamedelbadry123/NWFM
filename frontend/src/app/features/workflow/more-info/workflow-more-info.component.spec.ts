import { placeField, fits } from './more-info-placement';
import type { MoreInfoField } from './more-info.models';
import { TestBed } from '@angular/core/testing';
import { of, Subject, throwError } from 'rxjs';
import { LocaleService } from '@core/i18n/locale.service';
import { WorkflowMappingService } from '../mapping/workflow-mapping.service';
import { WorkflowWorkItemsService } from '../workflow-work-items.service';
import { WorkflowMoreInfoEditorComponent } from './workflow-more-info-editor.component';
import { WorkflowMoreInfoSnapshotComponent } from './workflow-more-info-snapshot.component';
import { moveItem, type MoreInfoLayout, type TaskTypeMoreInfo } from './more-info.models';

describe('Workflow More Info', () => {
  it('moves and resizes third-width widgets without changing their value bindings or earlier versions', () => {
    const source: MoreInfoField['source'] = {
      workflowDefinitionId: 'def',
      workflowVersionId: 'v1',
      nodeKey: 'n',
      kind: 'WorkflowInput',
      fieldKey: 'key',
      jsonPointer: '',
    };
    const selector: MoreInfoField['selector'] = {
      workflowDefinitionId: 'def',
      workflowVersionId: 'v1',
      mode: 'BusinessKey',
      multipleMatches: 'Latest',
    };
    const field: MoreInfoField = { id: 'a', labelEn: 'A', labelAr: '', source, selector };
    let v1: MoreInfoField[] = [];
    for (const [i, id] of ['a', 'b', 'c'].entries())
      v1 = placeField(v1, { ...field, id }, { row: 1, column: i * 2 + 1, span: 2 });
    expect(fits(v1, { row: 1, column: 2, span: 3 }, 'a')).toBe(false);
    const moved = placeField(v1, v1[0], { row: 2, column: 4, span: 3 });
    expect(moved.map((f) => f.id)).toEqual(['b', 'c', 'a']);
    expect(moved[2]).toMatchObject({ source, selector, placement: { row: 2, column: 4, span: 3 } });
    expect(v1[0].placement).toEqual({ row: 1, column: 1, span: 2 });
  });

  it('reorders a copy without changing the original or wrapping at a boundary', () => {
    const items = ['a', 'b', 'c'];
    expect(moveItem(items, 0, -1)).toBe(items);
    expect(moveItem(items, 2, -1)).toEqual(['a', 'c', 'b']);
    expect(items).toEqual(['a', 'b', 'c']);
  });

  it('keeps an explicit child-only source selection when there is one eligible parent', async () => {
    const moreInfoRelated = vi.fn(() => of([]));
    TestBed.configureTestingModule({
      providers: [
        { provide: LocaleService, useValue: { isRtl: () => false } },
        {
          provide: WorkflowMappingService,
          useValue: {
            moreInfoParents: () =>
              of([
                {
                  definitionId: 'parentDef',
                  versionId: 'parent',
                  versionNumber: 1,
                  name: 'Parent',
                },
              ]),
            moreInfoSources: () => of({ sources: [] }),
            moreInfoRelated,
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(WorkflowMoreInfoEditorComponent);
    const child = () => ({ definitionId: 'childDef', versionId: 'child' });
    fixture.componentRef.setInput('layout', { sections: [] });
    fixture.componentRef.setInput('owner', child);
    fixture.componentRef.setInput('root', child);
    fixture.componentRef.setInput('saveDraft', async () => undefined);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    await fixture.whenStable();
    const select = fixture.nativeElement.querySelector('select') as HTMLSelectElement;
    expect(select.value).toBe('parent');
    select.value = '';
    select.dispatchEvent(new Event('change'));
    await fixture.whenStable();
    fixture.detectChanges();
    expect(select.value).toBe('');
    expect(moreInfoRelated).toHaveBeenLastCalledWith('childDef', 'child');
  });

  it.each([false, true])(
    'keeps local choices available and separately pins related descendants (related catalog unavailable: %s)',
    async (offline: boolean) => {
      const field = {
        reference: {
          workflowDefinitionId: offline ? 'localDef' : 'childDef',
          workflowVersionId: offline ? 'local' : 'childVer',
          kind: 'FormField',
          nodeKey: 'Review',
          fieldKey: 'meter',
          jsonPointer: '',
          formId: 'form',
          formStepId: 'step',
          formVersion: 3,
        },
        label: 'Meter',
        breadcrumbs: ['Review', 'Meter'],
      };
      const sameNamed = Array.from({ length: 160 }, (_, i) => ({
        ...field,
        breadcrumbs: ['Inspection ' + i, 'Meter'],
        reference: { ...field.reference, nodeKey: 'inspection' + i },
      }));
      const api = {
        moreInfoSources: vi.fn(
          (_definition: string, version: string, related?: { versionId: string }) =>
            of({
              sources:
                related?.versionId === 'external' || (offline && version === 'local')
                  ? [...sameNamed, field]
                  : [],
            }),
        ),
        moreInfoRelated: () =>
          offline
            ? throwError(() => new Error('offline'))
            : of([
                {
                  name: 'External',
                  definitionId: 'externalDef',
                  versionId: 'external',
                  versionNumber: 3,
                },
              ]),
      };
      TestBed.configureTestingModule({
        providers: [
          { provide: LocaleService, useValue: { isRtl: () => false } },
          { provide: WorkflowMappingService, useValue: api },
        ],
      });
      const f = TestBed.createComponent(WorkflowMoreInfoEditorComponent);
      const initial: MoreInfoLayout = {
        sections: [{ id: 'a', labelEn: 'Details', labelAr: 'تفاصيل', fields: [] }],
      };
      f.componentRef.setInput('layout', initial);
      f.componentRef.setInput('owner', () => ({ definitionId: 'localDef', versionId: 'local' }));
      f.componentRef.setInput('root', () => ({ definitionId: 'parentDef', versionId: 'parent' }));
      f.componentRef.setInput('saveDraft', async () => undefined);
      f.componentRef.setInput('embedded', true);
      let saved: MoreInfoLayout = initial;
      f.componentInstance.layoutChange.subscribe((layout) => {
        saved = layout;
      });
      const el = f.nativeElement as HTMLElement;
      const settle = async () => {
        f.detectChanges();
        await f.whenStable();
        f.detectChanges();
      };
      const click = (label: string) =>
        Array.from(el.querySelectorAll('button'))
          .find((b) => b.textContent?.trim() === label)!
          .click();
      await settle();
      click('Add field');
      await settle();
      const search = el.querySelector<HTMLInputElement>('input[type=search]')!;
      search.value = 'Review / Meter';
      search.dispatchEvent(new Event('input'));
      await vi.waitFor(() => {
        f.detectChanges();
        const result = el.querySelector<HTMLButtonElement>('button[title$="Review / Meter"]');
        expect(result).toBeTruthy();
        result!.click();
      });
      await settle();
      click('Use field');
      const added = saved.sections[0].fields[0];
      expect(added.source).toEqual(field.reference);
      expect(added.placement).toEqual({ row: 1, column: 1, span: 2 });
      if (!offline)
        expect(api.moreInfoSources).toHaveBeenCalledWith(
          'parentDef',
          'parent',
          expect.objectContaining({ versionId: 'external' }),
        );
      expect(added.selector).toEqual(
        offline
          ? undefined
          : {
              mode: 'BusinessKey',
              workflowDefinitionId: 'externalDef',
              workflowVersionId: 'external',
              multipleMatches: 'Attention',
            },
      );
      expect(initial.sections[0].fields).toEqual([]);
    },
  );

  it('lays out stacked, side-by-side and right-aligned widgets, and moves a bound widget by drag and keyboard', async () => {
    TestBed.configureTestingModule({
      providers: [
        { provide: LocaleService, useValue: { isRtl: () => false } },
        {
          provide: WorkflowMappingService,
          useValue: { moreInfoSources: () => of({ sources: [] }), moreInfoRelated: () => of([]) },
        },
      ],
    });
    const f = TestBed.createComponent(WorkflowMoreInfoEditorComponent);
    const pin = { definitionId: 'd', versionId: 'v' };
    const source: MoreInfoField['source'] = {
      workflowDefinitionId: 'd',
      workflowVersionId: 'v',
      nodeKey: '$input',
      kind: 'WorkflowInput',
      fieldKey: 'number',
      jsonPointer: '',
    };
    const slots = [
      [1, 1, 6],
      [2, 1, 6],
      [3, 1, 2],
      [3, 3, 2],
      [3, 5, 2],
      [4, 5, 2],
    ];
    const fields = slots.map(([row, column, span], i) => ({
      id: 'w' + i,
      labelEn: 'Field ' + i,
      labelAr: 'قيمة ' + i,
      source,
      placement: { row, column, span },
    }));
    const layout: MoreInfoLayout = {
      sections: [{ id: 's', labelEn: 'Details', labelAr: 'تفاصيل', fields }],
    };
    f.componentRef.setInput('layout', layout);
    f.componentRef.setInput('owner', () => pin);
    f.componentRef.setInput('root', () => pin);
    f.componentRef.setInput('saveDraft', async () => undefined);
    f.componentRef.setInput('embedded', true);
    let latest = layout;
    f.componentInstance.layoutChange.subscribe((value) => {
      latest = value;
      f.componentRef.setInput('layout', value);
    });
    f.detectChanges();
    await f.whenStable();
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    const handle = () => el.querySelector<HTMLButtonElement>('[data-widget=w5] [draggable]')!;
    handle().dispatchEvent(new Event('dragstart', { bubbles: true }));
    f.detectChanges();
    el.querySelector('[data-slot="4-1"]')!.dispatchEvent(new Event('drop', { bubbles: true }));
    f.detectChanges();
    expect(latest.sections[0].fields.at(-1)).toMatchObject({
      id: 'w5',
      source,
      placement: { row: 4, column: 1, span: 2 },
    });
    handle().click();
    f.detectChanges();
    el.querySelector<HTMLButtonElement>('[data-slot="4-5"]')!.click();
    f.detectChanges();
    expect(latest).toEqual(layout);
    const button = (name: string) =>
      Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.trim() === name)!;
    button('Preview More Info').click();
    f.detectChanges();
    button('العربية').click();
    f.detectChanges();
    expect(el.querySelector('dl.authored')?.getAttribute('dir')).toBe('ltr');
    expect(el.querySelector('[data-widget=w5]')?.getAttribute('dir')).toBe('rtl');
    expect(el.querySelector('[data-widget=w5]')?.textContent).toContain('قيمة 5');
    button('Narrow preview').click();
    f.detectChanges();
    expect(Array.from(el.querySelectorAll('dt')).map((tag) => tag.textContent?.trim())).toEqual(
      fields.map((field) => field.labelAr),
    );
  });

  it('renders the instance panel directly and clears it when access changes', async () => {
    TestBed.configureTestingModule({
      providers: [
        { provide: LocaleService, useValue: { isRtl: () => false } },
        { provide: WorkflowWorkItemsService, useValue: {} },
      ],
    });
    const f = TestBed.createComponent(WorkflowMoreInfoSnapshotComponent);
    const panel: TaskTypeMoreInfo = {
      taskTypeId: 'inspection',
      taskTypeExecutionId: 'visit',
      taskTypeName: 'Inspection visit',
      taskTypeNodeKey: 'inspect',
      state: 'Active',
      executionStatus: 'Active',
      startedAt: '2026-12-03T19:00:00Z',
      endedAt: null,
      sections: [],
    };
    f.componentRef.setInput('moreInfo', panel);
    f.detectChanges();
    await f.whenStable();
    expect(f.nativeElement.textContent).toContain('Inspection visit');
    f.componentRef.setInput('moreInfo', null);
    f.detectChanges();
    await f.whenStable();
    expect(f.nativeElement.textContent).not.toContain('Inspection visit');
    expect(f.nativeElement.textContent).toContain('unavailable for this task');
  });

  it('discards old responses when switching tasks and renders localized values without exposing restricted fields', async () => {
    const old = new Subject<TaskTypeMoreInfo>();
    const current = new Subject<TaskTypeMoreInfo>();
    const load = vi.fn((id: string) => (id === 'first' ? old : current));
    TestBed.configureTestingModule({
      providers: [
        { provide: LocaleService, useValue: { isRtl: () => true } },
        { provide: WorkflowWorkItemsService, useValue: { taskTypeMoreInfoForWorkItem: load } },
      ],
    });
    const f = TestBed.createComponent(WorkflowMoreInfoSnapshotComponent);
    f.componentRef.setInput('workItemId', 'first');
    f.detectChanges();
    await f.whenStable();
    f.componentRef.setInput('workItemId', 'second');
    f.detectChanges();
    await f.whenStable();
    current.next({
      state: 'Active',
      executionStatus: 'Active',
      startedAt: '2026-12-03T19:00:00Z',
      endedAt: null,
      taskTypeId: 'type',
      taskTypeExecutionId: 'second',
      taskTypeName: 'Task Type',
      taskTypeNodeKey: 'second-node',
      sections: [
        {
          id: 's',
          titleAr: 'الطلب',
          titleEn: 'Request',
          fields: [
            { id: '1', labelEn: 'Count', labelAr: 'العدد', state: 'Available', value: 0 },
            {
              id: '2',
              labelEn: 'Secret',
              labelAr: 'مقيد',
              state: 'Restricted',
              value: 'never-render-this',
            },
          ],
        },
      ],
    });
    old.next({
      state: 'Historical',
      executionStatus: 'Completed',
      startedAt: '2026-12-03T18:55:00Z',
      endedAt: '2026-12-03T18:59:00Z',
      taskTypeId: 'type',
      taskTypeExecutionId: 'first',
      taskTypeName: 'Task Type',
      taskTypeNodeKey: 'first-node',
      sections: [],
    });
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('h3')?.textContent?.trim()).toBe('الطلب');
    expect(el.querySelector('dd')?.textContent?.trim()).toBe('0');
    expect(el.textContent).not.toContain('never-render-this');
    expect(load.mock.calls).toEqual([['first'], ['second']]);
  });
});
