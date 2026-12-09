import { inject } from '@angular/core';
import { CanActivateChildFn, CanActivateFn, Router } from '@angular/router';
import { environment } from '../../../environments/environment';
import { AuthStore } from '../auth/auth.store';
import { PERMISSIONS } from '../auth/permissions';

/**
 * The pages the workflow workspace opens besides its own. The sidebar lists the same ones, so a page
 * is never in the menu but refused, or reachable but missing from the menu.
 */
export const WORKSPACE_SHARED_ROUTES: readonly string[] = [
  '/forms',
  '/lookups',
  '/admin/teams',
  '/admin/users',
  '/admin/roles',
];

const WORKSPACE_ROUTES: readonly string[] = [
  '/admin/workflow/sla-policies',
  '/admin/workflow/definitions',
  '/org/workflow/tasks',
  ...WORKSPACE_SHARED_ROUTES,
];

export const workflowHomeGuard: CanActivateFn = () => {
  const auth = inject(AuthStore);
  const isAdmin = auth.roles().includes('Administrator');
  // Instances and field work live in the operations app, so only design and form users have a home here.
  const path =
    isAdmin || auth.hasAnyPermission(PERMISSIONS.manageDefinitions)
      ? '/admin/workflow/definitions'
      : auth.hasAnyPermission(PERMISSIONS.viewForms)
        ? '/forms'
        : '/auth/access-denied';
  return inject(Router).parseUrl(path);
};

export const workflowWorkspaceGuard: CanActivateChildFn = (_route, state) => {
  if (!environment.workflowWorkspace) return true;
  const path = state.url.split('?')[0];
  if (path === '/') return true;
  return (
    WORKSPACE_ROUTES.some((prefix) => path === prefix || path.startsWith(prefix + '/')) ||
    inject(Router).parseUrl('/admin/workflow/definitions')
  );
};
