import { Routes } from '@angular/router';
import { provideDynamicForms } from '../../shared/components/dynamic-form/provide-dynamic-forms';

/**
 * The lookups page. Formly is provided here, not app-wide: the activity type dialog previews its parameters with the
 * shared form renderer, and nothing else on the page needs it.
 */
export const LOOKUPS_ROUTES: Routes = [
  {
    path: '',
    providers: [provideDynamicForms()],
    loadComponent: () => import('./lookups.component').then((m) => m.LookupsComponent),
  },
];
