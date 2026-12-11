# Workflow More Info and status lookups

## Designer workflow

1. In the main workflow draft, select a Task Type and open **More Info** in its properties. The layout belongs to that occurrence in this workflow version. Reusing the same Task Type elsewhere gives it a separate layout.
2. Give every section English and Arabic names. Pick fields from the available sources and set their display labels and order. A field can refer to a workflow input, submitted form field, step metadata, routing output or event output.
3. For a related workflow, choose the workflow version and how to find the instance. Business-key and correlation-key matching support an explicit choice for multiple matches. An instance link uses a workflow input containing the target instance ID.
4. Save the draft and publish through the existing workflow publication flow. Publication validates source references, types, permissions and the owning workflow tree.

## Runtime design

Use `GET /api/workflow/instances/{instanceId}/task-types/more-info` to read all visible Task Type executions in start order, including completed ones and repeated visits. Use `GET /api/workflow/instances/{instanceId}/task-types/{executionId}/more-info` to read one execution. The execution ID is the main activity instance ID. Each response contains both IDs, the name, execution status, timestamps, sections and fields. A Task Type without configured sections returns `Unconfigured`.

Active executions read current sources. When a Task Type completes, the runtime saves its final field states and values alongside the execution, so a later step or workflow completion does not erase them. The API returns these values with state `Historical`. For executions completed before history was introduced, the API uses source records available at completion and marks unrecoverable sources `Unavailable`. In particular, a related-workflow selection needs the original capture to be read historically.

The instance workspace shows **More Info** for each visited Task Type. A child task shows the same values in **Task Type More Info**. In the operations application, a request's page reads the More Info of every visited Task Type, completed ones included, through `GET /api/workflow/activities/{rootInstanceId}`, and one visit's through `GET /api/workflow/activities/{rootInstanceId}/current-task-type?visitId={executionId}` (or `?workItemId={workItemId}`, where the server resolves the visit from the task). The execution must be a visited Task Type of that root; anything else answers 404. A selected visit is returned as `taskType`. Without a selector the same read keeps its existing body and returns the sole current Task Type, with its More Info, as `currentTaskType`; with none or several, `currentTaskType` is null. The field-activity and task grids keep their More Info popups. Both endpoints apply tenant and execution scope. Field reads recheck the viewer's access to each source, including stored values. `Missing`, `Restricted` and `Unavailable` fields have no readable value.

## Acceptance example

Configure sections on several Task Types and run the workflow. Read the first Task Type before and after its source value becomes available. After the workflow completes, use the list endpoint to display every visited Task Type with its own recorded values. Requests by another tenant must not find the instance or its executions.

## Lookup administration

Under Lookups, each tenant manages its own Activity Statuses, Task Type Statuses and Step Statuses. Each list starts with operational defaults. Create an entry with its stable code and English and Arabic names. Edit its labels or deactivate/reactivate it through the same tab. A code can be used independently in each category.

In Workflow setup, choose Activity status for the main workflow. Open the properties of a Task Type on the main canvas or a Step in the child to select its status. The draft stores the stable lookup code alongside the relevant element. Active entries are selectable, and a previously selected inactive entry retains its code until the designer clears or replaces it.
