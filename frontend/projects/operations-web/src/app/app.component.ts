import { Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { Toast } from 'primeng/toast';
import { LocaleService } from './core/i18n/locale.service';
import { ThemeService } from './core/theme/theme.service';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet, Toast],
  template: `
    <router-outlet />
    <p-toast
      [position]="locale.isRtl() ? 'top-left' : 'top-right'"
      [breakpoints]="{ '640px': { width: '92vw' } }"
    />
  `,
})
export class AppComponent {
  // Instantiated at startup so direction, language and theme apply before the first page renders.
  protected readonly locale = inject(LocaleService);
  protected readonly theme = inject(ThemeService);
}
