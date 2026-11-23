import { Routes } from '@angular/router';
import { authGuard, guestGuard, operatorGuard } from './core/guards/auth.guard';
import { ShellComponent } from './layout/shell.component';

export const routes: Routes = [
  {
    path: 'login',
    canActivate: [guestGuard],
    loadComponent: () => import('./features/auth/login.component').then((m) => m.LoginComponent),
  },
  {
    path: 'access-denied',
    loadComponent: () =>
      import('./features/auth/access-denied.component').then((m) => m.AccessDeniedComponent),
  },
  {
    path: '',
    component: ShellComponent,
    canActivate: [authGuard, operatorGuard],
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'dashboard' },
      {
        path: 'dashboard',
        loadComponent: () =>
          import('./features/dashboard/dashboard.component').then((m) => m.DashboardComponent),
      },
      {
        path: 'tasks',
        loadComponent: () =>
          import('./features/tasks/tasks-page.component').then((m) => m.TasksPageComponent),
      },
      {
        path: 'tasks/:workflowId',
        loadComponent: () =>
          import('./features/tasks/tasks-page.component').then((m) => m.TasksPageComponent),
      },
      {
        path: 'instances/:instanceId',
        loadComponent: () =>
          import('./features/tasks/instance-detail.component').then(
            (m) => m.InstanceDetailComponent,
          ),
      },
    ],
  },
  { path: '**', redirectTo: '' },
];
