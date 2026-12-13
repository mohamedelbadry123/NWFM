# NWFM

An independent workflow application extracted from the reference project's Workflow module. It contains an ASP.NET Core backend and an Angular frontend, using a fresh SQL Server database.

The application uses Auth login and permissions with one server-configured default tenant. The workflow workspace provides Workflows, New Instance, Instances and Lookups, while retaining the complete designer and runtime. See the [workspace guide](WORKFLOW_WORKSPACE.md) for architecture, migrations, local demo setup and a walkthrough.

## Start locally

Security rollout: initialization now runs separately from the request host.
Use an explicitly initialized, tenant-bound database and a restricted request
login. Existing administrator-based startup needs the
[tenant security rollout](docs/security/tenant-security.md#provisioning-and-rollout)
before serving requests. The isolated E2E launcher provisions both identities
automatically for disposable tests.

Prerequisites: .NET 10 SDK, Node.js 22.22.3+ (22.x), npm, SQL Server and the Microsoft `sqlcmd` tools. The [container setup](#containers) provisions these database identities for a local Docker deployment.

First initialize the database and provision its request identity below. Then run **start-dev.bat** from a terminal carrying the configured tenant, signing key and restricted connection string, or save those settings with .NET user secrets before double-clicking it. It opens a separate server window for each of the four applications: the management backend and frontend, and the [operations](#operations-application) backend and frontend. It installs frontend dependencies if missing. It checks all four ports before starting: existing healthy NWFM services are reused, while another application or an unhealthy service causes a clear error. It never silently switches ports. As each frontend and its API become ready, the launcher opens it in your default browser; run `start-dev.bat nobrowser` to skip that.

Reserve ports **4200** (frontend), **5081** (API), **4210** (operations frontend) and **5082** (operations API) for NWFM development on this machine. Other local applications and IIS sites must use separate ports. Stop the development servers before running the Docker configuration, which uses the same ports. The API launch profile, Angular proxy and Docker configuration all agree on port 5081; do not change just one to work around a conflict.

For a new local SQL Server database, run this once from PowerShell in the project directory using a Windows identity authorized to initialize it. Choose one immutable tenant GUID and independent random values for the signing key and request password. The request password must contain 32–128 ASCII letters, digits, `_`, `!` or `-` and satisfy SQL Server's password policy. Place real secrets only in your local environment or secret store.

```powershell
$env:ASPNETCORE_ENVIRONMENT = "Development"
$env:NWFM_TENANT_ID = "<tenant-guid>"
$env:Application__TenantId = $env:NWFM_TENANT_ID
$env:JwtSettings__SigningKey = "<random signing key of at least 32 bytes>"
$env:NWFM_RUNTIME_PASSWORD = "<independent strong request password>"
$env:ConnectionStrings__DefaultConnection = "Server=localhost;Database=NWFM_MeterAndCorrectiveDemo;Integrated Security=True;TrustServerCertificate=True"
dotnet restore backend/NWFM.sln
dotnet run --project backend/src/NWFM.Api --no-launch-profile -- --DatabaseStartup:InitializeOnly=true --DatabaseStartup:ApplyMigrations=true --DatabaseStartup:SeedData=true --DatabaseStartup:ApplySqlObjects=true
.\scripts\provision-local-runtime.ps1
$env:ConnectionStrings__DefaultConnection = "Server=localhost;Database=NWFM_MeterAndCorrectiveDemo;User Id=nwfm_request;Password=$env:NWFM_RUNTIME_PASSWORD;TrustServerCertificate=True;Max Pool Size=20"
Remove-Item Env:NWFM_RUNTIME_PASSWORD
```

The initialization command migrates, seeds local demo accounts/reference data and exits. The provisioning script only targets `localhost` / `NWFM`, validates the existing tenant binding and grants the request identity its required schema access. It never replaces data or an existing login's password. Use separately reviewed operator provisioning for another SQL Server or a business deployment; leave example-data seeding disabled there.

Keep the tenant ID, signing key, storage root and restricted connection configured for subsequent starts. The ordinary request host starts with every `DatabaseStartup` flag false:

```powershell
dotnet run --project backend/src/NWFM.Api
```

In another terminal:

```powershell
cd frontend
npm ci
npm start
```

Open http://localhost:4200. The API listens on http://localhost:5081 and its API explorer is at http://localhost:5081/swagger.

The checked-in Windows-authentication connection is an initialization template. A request host using an administrative identity is refused. All module migrations and SQL objects now run only in the separate initialization command; ordinary startup never updates the schema. Workflow examples additionally require `WorkflowDemo:Enabled=true` during initialization and local demo transports. Use a fresh NWFM database, never a reference project's database.

## Operations application

A second front end and back end for the operations team: operators sign in, see a dashboard, and work under **Tasks**, which opens one tab per published main workflow in their coverage. Each tab lists that workflow's instances with the step they are at, who holds it and when it is due. **Start new** begins an instance at one of the workflow's locations. A request's page (**View details**) shows its main data, status and location and every Task Type it has visited (completed, repeated and parallel ones included, current ones marked), each expandable to its Task Type information, More Info, steps (with the runs they call nested under them), submitted forms with their answers, forms still to fill, and task actions for whoever may act; the request's own steps are listed apart. **Open task type** shows one visit on its own in the same shape, and a Tasks row opens the visit owning its task (the request itself when no Task Type owns it). **Open workflow** shows the main workflow map with every current position and the paths that may follow; from one visit, that visit is also outlined with its own status, so an earlier visit is never presented as current.

- Backend: `backend/src/NWFM.Operations.Api` on **5082**. It uses the same tenant database, modules and security pipeline as `NWFM.Api`, but exposes only sign-in, `api/operations/*` and the workflow API's two field activity reads: `GET api/workflow/activities/{rootInstanceId}` (header, map, every visit in full and the request's own steps) and `GET api/workflow/activities/{rootInstanceId}/current-task-type` (one visit with header, map and the visits current now: `?visitId=` names a visit, `?workItemId=` the visit owning a task, resolved through the runs' parent links, with `Workflow.Activity.NoTaskType` when the request itself owns it; naming both answers 400; these return the visit as `taskType`. With neither, the body keeps its agreed shape, `activity`, `currentState`, `currentTaskType` and `activitySteps`, where `currentTaskType` is the sole current Task Type, or null with none or several current). Those reads are implemented in `Workflow.Api` and served in process by this host under its own authentication, tenant and coverage checks; the rest of the workflow API stays in the management application, and no request is forwarded to another host. Only a root request ID is accepted; a sub-workflow, unknown or out-of-coverage ID answers 404, as does a visit or task that is not this root's. Every form bound to a listed step can be previewed blank and read-only (the pinned version only, read once per request; "Preview unavailable" when it cannot be read), never with invented answers or a way to fill it. Steps of a run outside the caller's coverage are left out, More Info is read with the caller's own permissions, and task actions still need `ClaimTasks` plus real eligibility. Its tokens use the `NWFM.Operations` audience, so management and operations sessions cannot be swapped. It never initializes the database and does not run timers, outbox, inbox, integration delivery or C2M closure: keep `NWFM.Api` running for those.
- Frontend: Angular project `operations-web` in `frontend/projects/operations-web` on **4210**, proxying `/api` to 5082.
- Access: any of `ViewInstances` or `ClaimTasks`; starting needs `StartWorkflows`; actions need `ClaimTasks` plus real group or role eligibility. The seeded Participant role holds `ViewInstances` and `ClaimTasks`, but not `StartWorkflows`.

**start-dev.bat** starts both operations servers with the management ones. To run them by hand, use the same restricted connection, tenant and signing key as the management API:

```powershell
dotnet run --project backend/src/NWFM.Operations.Api
cd frontend; npm run start:operations
```

Open http://localhost:4210 and sign in. Seeding also creates `operator@localhost` / `Operator1!`, with the Supervisor role. That role can view, start and act on workflow work but administers nothing. It has no coverage rows, so it sees every location. The operator is registered as a workflow participant and joins the assignment groups that the seeds and demos create, so it can take their tasks as itself. Groups made later need it added explicitly. These are local development credentials only. Tasks whose step uses a Form Engine form still have to be completed in the management application.

### Client demo flows

Local initialization (`DatabaseStartup:SeedData=true`) seeds two complete demonstration workflows, so anyone who initializes the database and runs the app sees them in the operations application with three sample requests each:

- **Meter Replacement Technical Inspection** (فحص فني لتغيير عداد): _Meter Technical Inspection_ (register the request, inspect the meter on site, supervisor approval), then _Meter Replacement_ (schedule the crew, replace the meter, commissioning check).
- **Corrective Maintenance Follow-up** (الصيانة العلاجية): _Post-Repair Assessment_ (inspect the repaired site, estimate the reinstatement, supervisor approval), then _Reinstatement and Asphalt Works_ (schedule the works, reinstate and asphalt, final inspection).

Both carry statuses from the tenant's lookups: the Activity starts New and goes In Progress, each Task Type goes Pending, In Progress and Completed with its steps, each step is Ready when it opens, and the Activity is Completed at the end. Sample requests are only started for a flow the seed creates, so restarting never piles up requests. Set `ClientDemo:SeedOnInitialize=false` to skip this (the e2e harness does), and it is skipped with a warning when Lookups have no active cluster and CBU.

Each Task Type has a **More Info** layout on the main workflow (key answers and step status, shown on the request page) and a **Task More Info** layout on its child workflow (answers recorded by the earlier steps, shown on the task). The seed also completes the first one or two steps of the first sample requests with sample answers, so these panels show recorded values and not only blanks.

An administrator can also run it on demand through the management API, which starts `samples` new requests per workflow (0–10) on every call:

```powershell
$login = Invoke-RestMethod -Method Post http://localhost:5081/api/v1/auth/login -ContentType 'application/json' -Body '{"userName":"administrator@localhost","password":"Administrator1!"}'
Invoke-RestMethod -Method Post "http://localhost:5081/api/demo/seed?samples=3" -Headers @{ Authorization = "Bearer $($login.value.accessToken)" }
```

The seed builds everything from configuration:

- the Water Network Operations department and the Meter Replacement and Corrective Maintenance field activity types;
- a Sunday-to-Thursday calendar and an SLA for each activity type;
- the Operations team group, with the caller and `operator@localhost` as members;
- twelve Form Engine forms, four Task Types and four child workflows;
- the two published main workflows, at the first active CBU.

It calls no external system. It is additive: existing items are reused, never rewritten. The on-demand call runs only for administrators, in Development or where `ClientDemo:Enabled` is true.

## First workflow

1. Sign in, open **Lookups**, and check geography, departments and Field Activity Types.
2. In **Workflows**, create and publish child workflows, then a main workflow containing Main Activities. Each main activity runs its child before final approval.
3. In **New Instance**, select a published main workflow and start it. Tenant and binding are resolved automatically.
4. In **Instances**, open the execution tree and use permitted Approve, Reject or Add Comment actions. Rejection follows the configured rework route.
5. On explicitly marked demo instances, administrators can select a demo user. Ordinary requests always use the signed-in identity and real group membership.

## Forms

The **FormEngine** module (SQL schema `FormEngine`) holds the forms people fill in: a drag-and-drop builder, a
versioned publish lifecycle, and the submissions themselves. [docs/form-engine.md](docs/form-engine.md)
explains forms, fields and submission handling in depth.

1. Open **Forms**, create a form, then **Design fields** to lay it out. Saving keeps a working draft;
   nothing is registered until you publish.
2. **Publish** freezes the design as a version. It also records each field's data name and type in
   `FormEngine.FormFields`, and creates or widens the form's own submissions table.
3. Forms are filled through **Field tasks**: a task pins a form version, and its fill dialog uploads
   media as soon as a file is picked, so a submission carries references rather than bytes.
4. **Submissions** shows what has been filled in, rendered through the version each row answered.

Each form stores its submissions in its own table, `FormEngine.SUB_<CODE>`. The name is chosen at first
publish from the form code and never changes after that. A table holds only its own form's columns, so
no single table has to carry every field the application has ever seen. SQL Server's 1,024 columns per
table and 8,060 bytes per row now apply to one form, not to all of them. Publishing is locked per form,
so one form's publish does not block another's.

A data name is a SQL column, so it must be a legal identifier. It keeps one type **within its form**:
republishing a field under a different type is refused. Another form may use the same name with a
different type, and the **Field catalog** tab under **Lookups** flags such names. A form can store at most 500 fields.

Editing a published form reopens it as a draft; it keeps accepting submissions against its published
version until it is deprecated or archived, so work already pinned to a version is never broken.

Submissions carry a `ContextType`/`ContextId` pair naming what they were filled for. Task fills use
`Task` and the task's id. Other modules reach forms only through `IFormGateway` in `NWFM.Shared`.

After changing the FormEngine entities, generate the migration by hand (this project does not
auto-generate them), from `backend`:

```powershell
dotnet ef migrations add <Name> --project src/Modules/FormEngine/FormEngine.Infrastructure --startup-project src/NWFM.Api --output-dir Persistence/Migrations
```

Uploaded media is written under `FileStorage:Root` (`backend/src/NWFM.Api/Media` by default), which is
excluded from source control. The geolocation field uses Google Maps when
`frontend/public/config/app-config.json` carries a `googleMapsApiKey`, and falls back to manual
latitude/longitude entry when it does not.

## Field tasks and teams

The **Tasks** module (SQL schema `Task`) holds field work: each task is a place to visit and a form to
fill there.

1. **Admin → Field teams** creates a crew together with the login its members sign in with, and gives
   it a territory (org scopes: department, cluster, CBU, branch or operation area).
2. **Lookups → Task types** binds each kind of work to a published form and its SLA hours. Types can
   use different forms, so each kind of task collects its own inputs.
3. **Field tasks** raises a task at a location on the map. The task pins the type's form at its
   current published version.
4. **Assign** lists only active teams whose territory covers the task. Deadlines default from the SLA.
5. **Fill** saves the answers to the form's own table, linked to the task. A retried fill with the same
   client key is replayed, not stored twice.
6. A reviewer **approves** or **returns** the fill with a reason. A returned task is filled again. Any
   open task can be **expired**.

Every list and every action is limited to the caller's territory. A task outside it is reported as not
found. A team login sees only the tasks currently assigned to its team. Administrators and monitors are
unrestricted.

A task that carries a C2M field activity id, and whose type is marked as the closing type, closes that
activity in C2M when it is approved. The outcome (completed or cancelled, and the reason) comes from
the fill's `wfm_action_taken` answer; fields with a C2M parameter name travel with it. The integration
is off until `C2m:Enabled` is set, and every attempt is logged on the task's **C2M** tab. See
[docs/form-engine.md](docs/form-engine.md#13-closing-c2m-field-activities).

With `DatabaseStartup:SeedData` on, explicit initialization seeds two task types (bound to the two seeded forms), four
sample tasks around Riyadh, and the reference app's C2M action mappings. To generate a Tasks migration,
from `backend`:

```powershell
dotnet ef migrations add <Name> --project src/Modules/Tasks/Tasks.Infrastructure --startup-project src/NWFM.Api --output-dir Persistence/Migrations
```

The two modules used to live in the `FE` and `TK` schemas. During initialization each module first moves its
migration history table into the new schema, then a migration moves its tables, including every
per-form `SUB_` table. Apply these with the initialize-only command rather than `dotnet ef database update`,
which does not run that first step.

## Verify

```powershell
dotnet test backend/NWFM.sln
cd frontend
npm run build:prod
npm test -- --watch=false --browsers=ChromeHeadless
```

With the API running, from the project root:

```powershell
node scripts/smoke-test.mjs
```

Run the smoke test against a disposable, Auth-seeded database with workflow demos enabled. It verifies authenticated API availability, tenant isolation, real-user assignment, duplicate starts, concurrent claims, ownership and completion. The [workspace guide](WORKFLOW_WORKSPACE.md#verification-evidence) includes additional integration and process-restart checks.

To regenerate the Angular client after an API change, start the backend, then run `npm run generate:api` in `frontend`.

## Boundaries and extension points

Workflow improvements are tracked in [the implementation plan](WORKFLOW_ENGINE_ENHANCEMENT_PLAN.md) and [activity audit](WORKFLOW_ACTIVITY_AUDIT.md), with verified paths and operating boundaries. Configure API calls, email and authenticated callbacks using the [integration operator guide](WORKFLOW_INTEGRATIONS.md).

- Auth supplies identities, permissions and organizational reference data. Workflow uses reference-data and group-directory interfaces.
- `ICurrentTenant` resolves the configured tenant. Auth's JWT supplies the actor; participant headers cannot select another identity. Tenant headers, route values or body values cannot override the tenant.
- Normal Workflow participant `UserId` values match their Auth user IDs. Demo participants are separately marked and usable only through authorized demo-instance actions.
- Former workflow administration endpoints operate inside the configured tenant. Database filters include workflow versions and compiled child records; writes to another tenant are rejected.
- SQL schemas include `Auth`, `Workflow` and `Tenancy`; reference-project business data is not copied.
- Workflow XML retains its original `https://privora.io/workflow/v1` schema namespace for compatibility with the extracted compiler and designer. This is a format identifier; it makes no network request.
- The standalone outcome handler acknowledges results already stored in workflow history. Future integrations can implement capability, action, and outcome contracts without importing another product's modules.
- REST, SOAP, SMS and email are configured inside activity settings. Required delivery blocks advancement; background delivery remains visible after completion. Wait for Event handles authenticated incoming callbacks separately.

## Containers

The containers run the two APIs and the two frontends only. The database stays on the SQL Server installed on this machine, the same `NWFM_MeterAndCorrectiveDemo` database the local connection in `appsettings.json` (`Server=localhost;Database=NWFM_MeterAndCorrectiveDemo;Integrated Security=True`) uses. That SQL Server must accept SQL logins and listen on TCP 1433, because containers cannot use Windows authentication: they connect to `host.docker.internal,1433` as the restricted `nwfm_request` login. Change `NWFM_SQL_HOST` and `NWFM_SQL_PORT` in `.env` for another port.

The quickest way is **start-docker.bat**. It needs Docker Desktop, the .NET 10 SDK and `sqlcmd`. On its first run it creates `.env` with a new tenant ID and random secrets. On every run it:

1. initializes the database on this machine with your Windows identity, like the native setup above: migrations, SQL objects and the seeded accounts;
2. provisions `nwfm_request`;
3. starts all four containers and opens each frontend in your browser once it is ready.

Options:

- `start-docker.bat skip-init` skips the initialization step.
- `start-docker.bat nobrowser` does not open the browser.
- `stop-docker.bat` (or `start-docker.bat stop`) removes the containers and keeps the database, the media and key volumes and the images.

Before starting anything it checks ports 4200, 4210, 5081 and 5082 and names whatever holds them, such as a `start-dev.bat` server or another Docker project. Keep `.env`: the database and media volume are bound to its tenant and request password. To reuse a database you already initialized, put that database's tenant ID and `nwfm_request` password in `.env`.

By hand, with `.env` filled from `.env.example`:

```powershell
powershell -File scripts/initialize-docker-database.ps1
docker compose up --build -d backend frontend operations-backend operations-frontend
```

Open http://localhost:4200 (management) and http://localhost:4210 (operations). Both API images come from `backend/Dockerfile`: its default target is the management API, and `--target operations` builds the operations API. `frontend/Dockerfile` works the same way for the two frontends. The API containers run as a non-root user with initialization disabled, and their ports bind only to loopback. Media and data-protection keys persist in volumes; reusing them with another tenant ID fails. After a schema update, rerun start-docker.bat, which stops the request hosts before initializing. Changing an existing request password requires an explicit SQL credential rotation; provisioning never silently resets it.

This configuration seeds the development accounts `administrator@localhost` / `Administrator1!` and `operator@localhost` / `Operator1!`, and stores local secrets in the ignored `.env`. Use the [security rollout requirements](docs/security/tenant-security.md) for production secret injection, encrypted key storage, infrastructure isolation, backups, quotas and retention. The disposable SQL E2E suite separately verifies the request grants, binding guards and recovery lifecycle.

## Contribution quality gates

See [quality gates and end-to-end tests](docs/quality-gates.md) for setup, local checks, ChatGPT sign-in, CI replay, and the GitHub-only merge policy.
