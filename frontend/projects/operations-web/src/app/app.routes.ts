import { inject } from '@angular/core';
import { Routes } from '@angular/router';
import { StatusCatalogService } from './core/api/status-catalog';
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
    // Status labels, colours and open/closed flags come from the API once the operator is signed in.
    resolve: { statuses: () => inject(StatusCatalogService).load() },
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'dashboard' },
      {
        path: 'dashboard',
        data: {
          title: { en: 'Dashboard', ar: 'لوحة المعلومات' },
          subtitle: { en: 'Your work at a glance.', ar: 'نظرة سريعة على عملك.' },
        },
        loadComponent: () =>
          import('./features/dashboard/dashboard.component').then((m) => m.DashboardComponent),
      },
      {
        path: '',
        loadChildren: () => import('./features/tasks/tasks.routes').then((m) => m.TASK_ROUTES),
      },
    ],
  },
  { path: '**', redirectTo: '' },
];
