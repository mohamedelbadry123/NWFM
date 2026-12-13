# Workflow assignment to account roles

The designer's Assignment tab selects multiple existing identity roles for Task Types and Steps.
This does not create roles or change anyone's account roles or permission grants.

The selected role IDs are stored in the activity's versioned `configurationJson.assignmentRoleIds`.
Assignment is role based only: Assignment Groups no longer exist, and every human step needs at
least one role. An assignment key may still be kept as a label. Published versions remain read only.

Human tasks create one work item with Role candidates and eligible participant snapshots.
Role candidates are the source of assignment identity. Reassigning a task and redirecting it on
completion both target roles. SLA escalation reads `slaEscalationRoleIds` from the activity configuration.

Any selected role qualifies a user; all roles are not required. The account must still be enabled,
the user must be an active workflow participant in the task's tenant, and normal endpoint permissions
and organization scope checks still apply. Claiming uses the existing optimistic concurrency guard.
Role membership is read again for claiming, completing, delegation and workspace actions, so candidate
snapshots cannot retain authorization after a role is revoked. Task Type containers in hierarchical
workflows still advance automatically after their child workflow; selecting roles does not add a
new parent approval task. Each human Step has its own assignment.

Validation rejects unavailable, duplicate, malformed or excessive role IDs and mixed role/group
assignments. New role assignments are not a fallback to a broader group. The available and overdue
inboxes include eligible role tasks alongside legacy group tasks, and display the assigned role names.

## Activity type parameters and statuses

An activity type (Lookups → Activity types) can ask for parameters when an activity of it is started. They are a
Form Engine schema stored on the type (`ParametersSchemaJson`); the Operations app renders them below the common
fields and sends the answers as `parameters`. The server checks the answers against the type's schema, and the
activity keeps the schema it was filled against (`ParametersSchemaJson`, `ParametersJson` on the instance), so
editing the type later never rewrites a running activity.

Operations reads every engine status (labels, colours, open/closed flags) from
`GET /api/operations/lookups/engine-statuses`, served from `EngineStatusCatalog`.
