import { TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { ActivityParametersEditorComponent } from './activity-parameters-editor.component';
import { provideDynamicForms } from '../../shared/components/dynamic-form/provide-dynamic-forms';

const SCHEMA = JSON.stringify({
  name_en: 'Parameters',
  name_ar: 'Parameters',
  elements: [
    {
      type: 'text',
      label_en: 'Meter number',
      label_ar: 'رقم العداد',
      data_name: 'meter_no',
      required: true,
      max_length: 20,
    },
  ],
});

describe('ActivityParametersEditorComponent', () => {
  function create(schema: string | null) {
    TestBed.configureTestingModule({
      imports: [ActivityParametersEditorComponent],
      providers: [provideTranslateService({ fallbackLang: 'en' }), provideDynamicForms()],
    });
    const fixture = TestBed.createComponent(ActivityParametersEditorComponent);
    const changes: (string | null)[] = [];
    const validity: boolean[] = [];
    fixture.componentInstance.schemaJsonChange.subscribe((v) => changes.push(v));
    fixture.componentInstance.validChange.subscribe((v) => validity.push(v));
    fixture.componentRef.setInput('schemaJson', schema);
    fixture.detectChanges();
    return { fixture, changes, validity, el: fixture.nativeElement as HTMLElement };
  }

  it('shows the stored parameters, one row each', async () => {
    const { fixture, el } = create(SCHEMA);
    await fixture.whenStable();
    expect(el.querySelectorAll('[data-testid="parameter-row"]').length).toBe(1);
    expect((el.querySelector('[data-testid="parameter-key"]') as HTMLInputElement).value).toBe(
      'meter_no',
    );
  });

  it('adds a parameter, names its key from the label and writes a schema', async () => {
    const { fixture, changes, validity, el } = create(null);
    (el.querySelector('[data-testid="parameter-add"] button') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(validity.at(-1)).toBe(false);

    const label = el.querySelector('[data-testid="parameter-label-en"]') as HTMLInputElement;
    label.value = 'Meter number';
    label.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    const schema = JSON.parse(changes.at(-1)!);
    expect(schema.elements).toHaveLength(1);
    expect(schema.elements[0]).toMatchObject({
      type: 'text',
      data_name: 'meter_number',
      label_en: 'Meter number',
      required: false,
    });
    expect(validity.at(-1)).toBe(true);
  });

  it('keeps properties of a field it does not edit', () => {
    const { fixture, changes, el } = create(SCHEMA);
    const key = el.querySelector('[data-testid="parameter-key"]') as HTMLInputElement;
    key.value = 'meter_id';
    key.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(JSON.parse(changes.at(-1)!).elements[0]).toMatchObject({
      data_name: 'meter_id',
      max_length: 20,
      label_ar: 'رقم العداد',
    });
  });

  it('refuses a key that two parameters share', () => {
    const { fixture, validity, el } = create(SCHEMA);
    (el.querySelector('[data-testid="parameter-add"] button') as HTMLButtonElement).click();
    fixture.detectChanges();
    const rows = el.querySelectorAll('[data-testid="parameter-row"]');
    const label = rows[1].querySelector('[data-testid="parameter-label-en"]') as HTMLInputElement;
    label.value = 'Meter no';
    label.dispatchEvent(new Event('input'));
    const key = rows[1].querySelector('[data-testid="parameter-key"]') as HTMLInputElement;
    key.value = 'meter_no';
    key.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(validity.at(-1)).toBe(false);
    expect(el.querySelector('[data-testid="parameter-problem"]')).not.toBeNull();
  });

  it('removes a parameter and clears the schema when none is left', () => {
    const { fixture, changes, el } = create(SCHEMA);
    (el.querySelector('[data-testid="parameter-remove"] button') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(changes.at(-1)).toBeNull();
  });
});
