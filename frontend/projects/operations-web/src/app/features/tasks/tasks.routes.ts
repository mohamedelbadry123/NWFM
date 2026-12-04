import { Routes } from '@angular/router';
import { provideDynamicForms } from '@nwfm/shared/components/dynamic-form/provide-dynamic-forms';

const FIELD_ACTIVITIES_HEADER = {
  title: { en: 'Field activities', ar: 'الأنشطة الميدانية' },
  subtitle: {
    en: 'The requests of each main workflow and the step each one is at.',
    ar: 'طلبات كل مسار عمل رئيسي والخطوة التي وصل إليها كل منها.',
  },
};

const TASKS_HEADER = {
  title: { en: 'Tasks', ar: 'المهام' },
  subtitle: {
    en: 'Every task across your field activities, most urgent first.',
    ar: 'كل المهام عبر أنشطتك الميدانية، الأكثر إلحاحاً أولاً.',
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
        path: 'field-activities',
        data: FIELD_ACTIVITIES_HEADER,
        loadComponent: () =>
          import('./field-activities-page.component').then((m) => m.FieldActivitiesPageComponent),
      },
      {
        path: 'field-activities/:workflowId',
        data: FIELD_ACTIVITIES_HEADER,
        loadComponent: () =>
          import('./field-activities-page.component').then((m) => m.FieldActivitiesPageComponent),
      },
      {
        path: 'tasks',
        data: TASKS_HEADER,
        loadComponent: () =>
          import('./task-list-page.component').then((m) => m.TaskListPageComponent),
      },
      // Workflow tabs used to live under /tasks; old links land on the same tab.
      { path: 'tasks/:workflowId', redirectTo: 'field-activities/:workflowId' },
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
