import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthStore } from '../auth/auth.store';
import { ADMINISTRATOR_ROLE, OPERATOR_PERMISSIONS } from '../auth/permissions';

export const authGuard: CanActivateFn = (_route, state) => {
  const store = inject(AuthStore);
  const router = inject(Router);
  if (store.isAuthenticated()) return true;
  router.navigate(['/login'], { queryParams: { returnUrl: state.url } });
  return false;
};

export const guestGuard: CanActivateFn = () => {
  const store = inject(AuthStore);
  const router = inject(Router);
  if (!store.isAuthenticated()) return true;
  router.navigate(['/']);
  return false;
};

/** A signed-in account that holds no operator permission sees an explanation instead of empty pages. */
export const operatorGuard: CanActivateFn = () => {
  const store = inject(AuthStore);
  const router = inject(Router);
  if (store.roles().includes(ADMINISTRATOR_ROLE) || store.hasAnyPermission(...OPERATOR_PERMISSIONS))
    return true;
  router.navigate(['/access-denied']);
  return false;
};
