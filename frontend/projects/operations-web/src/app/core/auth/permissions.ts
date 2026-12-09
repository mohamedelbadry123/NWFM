export const ADMINISTRATOR_ROLE = 'Administrator';

/** The permissions the operations application reads. Grants are managed in the management application. */
export const PERMISSIONS = {
  startWorkflows: 'StartWorkflows',
  viewInstances: 'ViewInstances',
  claimTasks: 'ClaimTasks',
  /** Hand a step to a field team, or return it to its pool. */
  assignTasks: 'AssignTasks',
  /** Edit a request's main data and cancel it. */
  manageInstances: 'ManageInstances',
} as const;

/** Holding either is enough to use the operations application (the server's Operators policy). */
export const OPERATOR_PERMISSIONS = [PERMISSIONS.viewInstances, PERMISSIONS.claimTasks] as const;

/** Whether the signed-in account holds the permission, or is an administrator (who holds every one). */
export function mayDo(
  store: { roles(): readonly string[]; hasPermission(permission: string): boolean },
  permission: string,
): boolean {
  return store.roles().includes(ADMINISTRATOR_ROLE) || store.hasPermission(permission);
}
