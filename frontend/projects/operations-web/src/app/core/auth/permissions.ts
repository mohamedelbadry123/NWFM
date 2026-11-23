export const ADMINISTRATOR_ROLE = 'Administrator';

/** The permissions the operations application reads. Grants are managed in the management application. */
export const PERMISSIONS = {
  startWorkflows: 'StartWorkflows',
  viewInstances: 'ViewInstances',
  claimTasks: 'ClaimTasks',
} as const;

/** Holding either is enough to use the operations application (the server's Operators policy). */
export const OPERATOR_PERMISSIONS = [PERMISSIONS.viewInstances, PERMISSIONS.claimTasks] as const;
