import {
  ApplicationConfig,
  inject,
  provideAppInitializer,
  provideZoneChangeDetection,
} from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { provideRouter, withComponentInputBinding, withInMemoryScrolling } from '@angular/router';
import { provideAnimationsAsync } from '@angular/platform-browser/animations/async';
import { provideTranslateService } from '@ngx-translate/core';
import { provideTranslateHttpLoader } from '@ngx-translate/http-loader';
import { MessageService } from 'primeng/api';
import { providePrimeNG } from 'primeng/config';
import { AppConfigService } from '@nwfm/core/config/app-config.service';
import { routes } from './app.routes';
import { authInterceptor } from './core/interceptors/auth.interceptor';
import { sharedApiInterceptor } from './core/interceptors/shared-api.interceptor';
import { StatusCatalogService } from './core/api/status-catalog';
import { WaterPreset } from './core/theme/water-preset';

export const appConfig: ApplicationConfig = {
  providers: [
    provideZoneChangeDetection({ eventCoalescing: true }),
    provideRouter(
      routes,
      withComponentInputBinding(),
      withInMemoryScrolling({ scrollPositionRestoration: 'top' }),
    ),
    // The shared management components call the management API; point them at this app's routes first.
    provideHttpClient(withInterceptors([sharedApiInterceptor, authInterceptor])),
    // The management app's theme: PrimeNG's Water preset, dark mode keyed on the `.dark` class.
    provideAnimationsAsync(),
    providePrimeNG({
      theme: {
        preset: WaterPreset,
        options: { darkModeSelector: '.dark' },
      },
    }),
    // One toast host for the whole app (app.component.ts), shared with the reused management components.
    MessageService,
    // The shared form renderer, map and org pickers label themselves through these translations.
    provideTranslateService({ fallbackLang: 'en' }),
    provideTranslateHttpLoader({ prefix: '/assets/i18n/', suffix: '.json' }),
    // The Google Maps key, read before the first map is drawn.
    provideAppInitializer(() => inject(AppConfigService).load()),
    // Status labels, colours and open/closed flags come from the API, never from this app.
    provideAppInitializer(() => firstValueFrom(inject(StatusCatalogService).load())),
  ],
};
