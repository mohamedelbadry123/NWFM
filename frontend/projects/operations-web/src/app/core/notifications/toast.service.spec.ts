import { TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { MessageService, ToastMessageOptions } from 'primeng/api';
import { beforeEach, describe, expect, it } from 'vitest';
import { ToastService } from './toast.service';

describe('ToastService', () => {
  let shown: ToastMessageOptions[];
  let toast: ToastService;

  beforeEach(() => {
    shown = [];
    const messages = { add: (message: ToastMessageOptions) => shown.push(message) };
    TestBed.configureTestingModule({
      providers: [provideTranslateService(), { provide: MessageService, useValue: messages }],
    });
    toast = TestBed.inject(ToastService);
  });

  it('shows a success through PrimeNG', () => {
    toast.success('Saved.');
    expect(shown).toEqual([
      expect.objectContaining({ severity: 'success', detail: 'Saved.', life: 4000 }),
    ]);
  });

  it('keeps errors on screen longer', () => {
    toast.error('Failed.');
    expect(shown).toEqual([
      expect.objectContaining({ severity: 'error', detail: 'Failed.', life: 6000 }),
    ]);
  });
});
