import { Routes } from '@angular/router';
import { provideDynamicForms } from '@nwfm/shared/components/dynamic-form/provide-dynamic-forms';

const TASKS_HEADER = {
  title: { en: 'Tasks', ar: 'المهام' },
  subtitle: {
    en: 'Instances of each main workflow and the step each one is at.',
    ar: 'نسخ كل مسار عمل رئيسي والخطوة التي وصلت إليها.',
  },
};

/**
 * The task screens, loaded on first use. They draw Form Engine forms, so the form renderer's field
 * types are registered here rather than for the whole app.
 */
export const TASK_ROUTES: Routes = [
  {
    path: '',
    providers: [provideDynamicForms()],
    children: [
      {
        path: 'tasks',
        data: TASKS_HEADER,
        loadComponent: () => import('./tasks-page.component').then((m) => m.TasksPageComponent),
      },
      {
        path: 'tasks/:workflowId',
        data: TASKS_HEADER,
        loadComponent: () => import('./tasks-page.component').then((m) => m.TasksPageComponent),
      },
      {
        path: 'instances/:instanceId',
        data: {
          title: { en: 'Request details', ar: 'تفاصيل الطلب' },
          subtitle: {
            en: 'Where the request is, who holds it and what happened so far.',
            ar: 'أين وصل الطلب ومن يتولاه وما الذي حدث حتى الآن.',
          },
        },
        loadComponent: () =>
          import('./instance-page.component').then((m) => m.InstancePageComponent),
      },
    ],
  },
];
