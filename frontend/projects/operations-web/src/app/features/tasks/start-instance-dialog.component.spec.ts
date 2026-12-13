import { Component, forwardRef, input, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Observable, of } from 'rxjs';
import { OperationsApiService } from '@ops/core/api/operations-api.service';
import type { OperationsWorkflow } from '@ops/core/api/operations.models';
import { LocaleService } from '@ops/core/i18n/locale.service';
import { DynamicFormRendererComponent } from '@nwfm/shared/components/dynamic-form/dynamic-form-renderer.component';
import { InstanceFieldsComponent, emptyDraft } from './instance-fields.component';
import { StartInstanceDialogComponent } from './start-instance-dialog.component';

const SCHEMA = JSON.stringify({
  elements: [{ type: 'text', data_name: 'meter_no', label_en: 'Meter number', required: true }],
});

const WORKFLOW: OperationsWorkflow = {
  id: 'wf-1',
  name: 'Meter installation',
  nameAr: null,
  definitionKey: 'METER',
  versionId: 'v1',
  versionNumber: 1,
  canStart: true,
  startLocations: [],
  fieldActivityTypeId: 'type-1',
  fieldActivityCode: 'INST',
};

@Component({
  selector: 'app-dynamic-form-renderer',
  standalone: true,
  template: '<span data-testid="renderer-stub"></span>',
  // The dialog finds its renderer by the real class, so the stub answers to it.
  providers: [
    { provide: DynamicFormRendererComponent, useExisting: forwardRef(() => RendererStub) },
  ],
})
class RendererStub {
  readonly definition = input<Record<string, unknown> | null>(null);
  readonly readOnly = input(false);
  valid = true;
  validate(): boolean {
    return this.valid;
  }
  invalidCount(): number {
    return this.valid ? 0 : 1;
  }
  payload(): Record<string, unknown> {
    return { meter_no: 'M-1' };
  }
}

@Component({ selector: 'ops-instance-fields', standalone: true, template: '' })
class FieldsStub {
  readonly value = input<unknown>(null);
  readonly locationSeed = input<unknown>(null);
  readonly disabled = input(false);
}

describe('StartInstanceDialogComponent', () => {
  const start = vi.fn<(...args: unknown[]) => Observable<string>>(() => of('instance-1'));

  function render(schemas: Map<string, string | null>) {
    start.mockClear();
    TestBed.configureTestingModule({
      imports: [StartInstanceDialogComponent],
      providers: [
        { provide: OperationsApiService, useValue: { start } },
        {
          provide: LocaleService,
          useValue: {
            locale: signal<'en' | 'ar'>('en'),
            t: (en: string) => en,
            name: (en: string | null) => en ?? '',
          },
        },
      ],
    });
    TestBed.overrideComponent(StartInstanceDialogComponent, {
      remove: { imports: [DynamicFormRendererComponent, InstanceFieldsComponent] },
      add: { imports: [RendererStub, FieldsStub] },
    });
    const fixture = TestBed.createComponent(StartInstanceDialogComponent);
    fixture.componentRef.setInput('workflows', [WORKFLOW]);
    fixture.componentRef.setInput('activityTypeNames', new Map([['INST', 'Installation']]));
    fixture.componentRef.setInput('activityTypeSchemas', schemas);
    fixture.detectChanges();
    return fixture;
  }

  const body = () => document.body;

  afterEach(() => {
    body()
      .querySelectorAll('.p-dialog-mask, .p-dialog')
      .forEach((n) => n.remove());
  });

  it('asks for the activity type’s parameters below the common fields', () => {
    const fixture = render(new Map([['INST', SCHEMA]]));
    fixture.detectChanges();
    expect(body().querySelector('[data-testid="activity-parameters"]')).not.toBeNull();
    expect(body().querySelector('[data-testid="renderer-stub"]')).not.toBeNull();
  });

  function fill(fixture: ReturnType<typeof render>) {
    (fixture.componentInstance as unknown as { draft: { set(v: unknown): void } }).draft.set({
      ...emptyDraft(),
      location: { clusterCode: 'C1', cbuCode: 'B1', branchCode: null, operationAreaCode: null },
      point: { lat: 30, lng: 31 },
    });
    fixture.detectChanges();
  }

  const submit = (fixture: ReturnType<typeof render>) =>
    (fixture.componentInstance as unknown as { submit(): void }).submit();

  it('sends the answers with the start', () => {
    const fixture = render(new Map([['INST', SCHEMA]]));
    fill(fixture);
    submit(fixture);
    expect(start).toHaveBeenCalledTimes(1);
    expect(start.mock.calls[0]![4]).toEqual({ meter_no: 'M-1' });
  });

  it('does not start while a parameter is incomplete', () => {
    const fixture = render(new Map([['INST', SCHEMA]]));
    fill(fixture);
    fixture.debugElement.query(
      (d) => d.componentInstance instanceof RendererStub,
    ).componentInstance.valid = false;
    submit(fixture);
    expect(start).not.toHaveBeenCalled();
  });

  it('sends no parameters for a type that asks for none', () => {
    const fixture = render(new Map([['INST', null]]));
    fill(fixture);
    submit(fixture);
    expect(start.mock.calls[0]![4]).toBeNull();
  });

  it('asks for nothing extra when the type has no parameters', () => {
    const fixture = render(new Map([['INST', null]]));
    fixture.detectChanges();
    expect(body().querySelector('[data-testid="activity-parameters"]')).toBeNull();
  });
});
