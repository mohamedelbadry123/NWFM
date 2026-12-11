import { inject } from '@angular/core';
import { RedirectFunction, Router, Routes } from '@angular/router';
import { provideDynamicForms } from '@nwfm/shared/components/dynamic-form/provide-dynamic-forms';

const FIELD_ACTIVITIES_HEADER = {
  title: { en: 'Field activities', ar: 'الأنشطة الميدانية' },
  subtitle: {
    en: 'Every request across your workflows, with your saved tabs and the step each one is at.',
    ar: 'كل الطلبات عبر مسارات العمل، مع تبويباتك المحفوظة والخطوة التي وصل إليها كل منها.',
  },
};

const TASKS_HEADER = {
  title: { en: 'Tasks', ar: 'المهام' },
  subtitle: {
    en: 'Every task across your field activities, most urgent first.',
    ar: 'كل المهام عبر أنشطتك الميدانية، الأكثر إلحاحاً أولاً.',
  },
};

/** Old per-workflow links open the one grid narrowed to that workflow (`?workflowId=`). */
const toWorkflowFilter: RedirectFunction = ({ params }) =>
  inject(Router).createUrlTree(['/field-activities'], {
    queryParams: { workflowId: params['workflowId'] },
  });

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
      { path: 'field-activities/:workflowId', redirectTo: toWorkflowFilter },
      {
        path: 'tasks',
        data: TASKS_HEADER,
        loadComponent: () =>
          import('./task-list-page.component').then((m) => m.TaskListPageComponent),
      },
      // Workflow tabs used to live under /tasks and /field-activities/:id; old links land on the filtered grid.
      { path: 'tasks/:workflowId', redirectTo: toWorkflowFilter },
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
      {
        path: 'instances/:instanceId/task-types/:executionId',
        data: {
          title: { en: 'Task type details', ar: 'تفاصيل نوع المهمة' },
          subtitle: {
            en: 'One task type visit of a request: its steps, forms and status.',
            ar: 'زيارة نوع مهمة واحدة من الطلب: خطواتها ونماذجها وحالتها.',
          },
        },
        loadComponent: () =>
          import('./instance-page.component').then((m) => m.InstancePageComponent),
      },
    ],
  },
];
