import { test } from '@e2e-dev/web';
import { expect } from 'e2e';
import { randomUUID } from 'node:crypto';
import { addCurrentReviewer } from './support/activity-forms.js';
import { signIn } from './support/login.js';
import type { TaskTypeMoreInfo } from '../frontend/src/app/features/workflow/more-info/more-info.models.js';
import { createDesignerFoundation } from './support/designer-foundation.js';
import { designerAccounts } from './support/designer-accounts.js';
import { startOwnedTree, type MappingFixture } from './support/mapping-runtime.js';
import {
  cloneRelease,
  createIntake,
  publishRelease,
  type Release,
} from './support/release-compatibility.js';
import { tenantA, tenantB } from './support/tenant-security.js';

const accounts = designerAccounts('release-compatibility');
interface Activity {
  id: string;
  moreInfo?: TaskTypeMoreInfo | null;
  isCurrentTaskType?: boolean | null;
  currentSteps?: { instanceId: string; stepExecutionId: string; workItemIds: string[] }[];
  nodeKey: string;
  name: string;
  businessStatus?: { code: string };
  tasks: { task: { id: string; status: string } }[];
}
interface Detail {
  tree: {
    id: string;
    parentActivityInstanceId?: string;
    status: string;
    businessStatus?: { code: string };
    activities: Activity[];
  }[];
  history: { type: string; nodeKey?: string; payloadJson: string }[];
}
interface Cohort {
  root: string;
  f: MappingFixture;
  release: Release;
}
const detail = (c: Cohort) => c.f.api<Detail>('workflow/workspace/instances/' + c.root);
function activity(d: Detail, key: string) {
  return d.tree.flatMap((run) => run.activities).find((a) => a.nodeKey === key);
}
async function taskAt(c: Cohort, key: string) {
  let id: string | undefined;
  await expect
    .poll(async () => {
      id = activity(await detail(c), key)?.tasks.find(({ task }) =>
        ['Claimed', 'Pending'].includes(task.status),
      )?.task.id;
      return id;
    })
    .toBeTruthy();
  return id!;
}
async function approve(f: MappingFixture, id: string, notes: string, retry = false) {
  const { formVisitId } = await f.api<{ formVisitId: string }>(
    'workflow/work-items/' + id + '/claim',
    'POST',
  );
  const input = {
    requestId: randomUUID(),
    action: 'APPROVE',
    formVisitId,
    formValues: { route: 'NEXT', notes },
  };
  const act = () => f.api('workflow/workspace/tasks/' + id + '/actions', 'POST', input, 204);
  await act();
  if (retry) await act();
}
async function assertPin(f: MappingFixture, id: string, expected: string) {
  expect(
    (await f.api<{ pinnedWorkflowVersionId: string }>('workflow/runtime/instances/' + id))
      .pinnedWorkflowVersionId,
  ).toBe(expected);
}
const workInfo = (f: MappingFixture, id: string) =>
  f.api<TaskTypeMoreInfo>('workflow/work-items/' + id + '/task-type-more-info');

function assertLayout(info: TaskTypeMoreInfo, release: Release, note?: string) {
  const field = (id: string, value: string | undefined) => ({
    id,
    label: id + ' ' + release.name,
    state: value === undefined ? 'Missing' : 'Available',
    value: value ?? null,
    placement: (id === 'notes' ? release.notePlacement : release.routePlacement) ?? null,
  });
  const notes = field('notes', note);
  const route = field('route', note === undefined ? undefined : 'NEXT');
  const inspection = {
    title: 'Inspection ' + release.name,
    fields: release.extraSection ? [notes] : [notes, route],
  };
  const expected = release.extraSection
    ? [inspection, { title: 'Routing ' + release.name, fields: [route] }]
    : [inspection];
  expect(
    info.sections.map((s) => ({
      title: s.titleEn,
      fields: s.fields.map((f) => ({
        id: f.id,
        label: f.labelEn,
        state: f.state,
        value: f.value ?? null,
        placement: f.placement ?? null,
      })),
    })),
  ).toEqual(expected);
}

for (const [tenantName, tenant] of [
  ['A', tenantA],
  ['B', tenantB],
] as const) {
  test(
    'tenant ' + tenantName + ' preserves four workflow releases through v3 publication',
    async ({ app, browser, screen }) => {
      async function login() {
        const user = accounts.next();
        await screen.getByLabel('Username').fill(user.username);
        await screen.getByLabel('Password').fill(user.password);
        await signIn(browser, () => screen.getByRole('button', 'Sign in').click());
        await expect(screen.getByRole('link', 'Workflows', { exact: true })).toBeVisible();
      }
      await app.open(tenant.origin + '/login');
      await login();
      let f = await createDesignerFoundation(browser);
      const intake = await createIntake(f);
      const code = 'REL' + randomUUID().slice(0, 8).toUpperCase();
      const label = 'Awaiting inspection ' + tenantName;
      const retired = await f.api<{ value: { id: string } }>(
        'v1/lookups/activity-statuses',
        'POST',
        { code, nameEn: label, nameAr: label },
        201,
      );
      const releases: Release[] = [
        { name: 'legacy', label: 'Not configured', extraSection: true },
        {
          name: 'v1',
          entry: 'AWAITING_REVIEW',
          result: code,
          task: 'BLOCKED',
          step: 'BLOCKED',
          label,
          notePlacement: { row: 1, column: 1, span: 6 },
          routePlacement: { row: 1, column: 1, span: 3 },
          extraSection: true,
        },
        {
          name: 'v2',
          entry: 'IN_PROGRESS',
          result: 'CORRECTION_REQUIRED',
          task: 'IN_PROGRESS',
          step: 'READY',
          label: 'Correction Required',
          notePlacement: { row: 1, column: 5, span: 2 },
          routePlacement: { row: 1, column: 1, span: 2 },
          extraSection: false,
        },
        {
          name: 'v3',
          entry: 'AWAITING_REVIEW',
          result: 'COMPLETED',
          task: 'COMPLETED',
          step: 'IN_PROGRESS',
          label: 'Completed',
          notePlacement: { row: 1, column: 2, span: 4 },
          routePlacement: { row: 2, column: 1, span: 6 },
          extraSection: false,
        },
      ];
      const branches = tenantName === 'A' ? ['left', 'right'] : ['right', 'left'];
      const pending: { c: Cohort; id: string; before?: TaskTypeMoreInfo }[] = [];
      let past: { url: string; value: TaskTypeMoreInfo } | undefined;
      const finishOwner = async (c: Cohort, first: string) => {
        const { release: r, f } = c;
        const before = await detail(c);
        const owner = activity(before, 'owner')!;
        const child = before.tree.find((run) => run.parentActivityInstanceId === owner.id)!;
        await assertPin(f, c.root, f.parent.versionId);
        await assertPin(f, child.id, f.draft.versionId);
        const origin = activity(before, 'a')!;
        expect(origin.name).toBe('a ' + r.name);
        expect(before.tree.find((run) => run.id === c.root)!.businessStatus?.code).toBe(r.entry);
        expect(origin.businessStatus?.code).toBe(r.step ? 'READY' : undefined);
        const initial = await workInfo(f, first);
        expect(owner.moreInfo).toEqual(initial);
        expect(owner.isCurrentTaskType).toBe(true);
        expect(owner.currentSteps).toMatchObject([
          { instanceId: child.id, stepExecutionId: origin.id, workItemIds: [first] },
        ]);
        expect(initial.state).toBe('Active');
        assertLayout(initial, r);
        const note = tenantName + ' ' + r.name + ' ' + c.root;
        await approve(f, first, note, true);
        const second = await taskAt(c, 'b');
        const after = await detail(c);
        expect(activity(after, 'owner')!.currentSteps).toMatchObject([
          { stepExecutionId: activity(after, 'b')!.id, workItemIds: [second] },
        ]);
        expect(after.tree.find((run) => run.id === c.root)!.businessStatus?.code).toBe(r.result);
        expect(activity(after, 'owner')!.businessStatus?.code).toBe(r.task);
        expect(activity(after, 'b')!.businessStatus?.code).toBe(r.step);
        expect(activity(after, 'b')!.name).toBe('b ' + r.name);
        const changes = after.history
          .filter((h) => h.type === 'BusinessStatusChanged')
          .map((h) => JSON.parse(h.payloadJson));
        if (r.result) {
          expect(
            changes.filter((h) => h.level === 'Activity' && h.transitionKey === 'next'),
          ).toEqual([
            expect.objectContaining({
              previous: r.entry,
              current: r.result,
              versionId: f.draft.versionId,
            }),
          ]);
          expect(
            changes.filter((h) => h.level === 'Activity' && h.transitionKey === 'enterOwner'),
          ).toEqual([expect.objectContaining({ current: r.entry, versionId: f.parent.versionId })]);
        } else expect(changes).toHaveLength(0);
        expect(after.history.filter((h) => h.type === 'JoinCompleted')).toHaveLength(1);
        const captured = await workInfo(f, second);
        assertLayout(captured, r, note);
        await app.open(tenant.origin + '/admin/workflow/instances/' + c.root);
        await expect(
          screen.getByText('Activity status · ' + r.label, { exact: true }),
        ).toBeVisible();
        await app.open(tenant.origin + '/org/workflow/tasks/' + second);
        await screen.getByRole('tab', 'Task Type More Info', { exact: true }).click();
        const panel = screen.getByTestId('more-info-snapshot');
        await expect(panel.getByRole('heading', 'Inspection ' + r.name)).toBeVisible();
        await expect(panel).toContainText(note);
        const grid = await browser.evaluate(() =>
          JSON.stringify(
            Array.from(
              document.querySelectorAll('[data-testid="more-info-snapshot"] [data-widget]'),
              (el) => ({
                id: el.getAttribute('data-widget'),
                row: getComputedStyle(el).gridRowStart,
                col: getComputedStyle(el).gridColumnStart,
                span: getComputedStyle(el).gridColumnEnd,
              }),
            ),
          ),
        );
        const gridFields = r.name === 'v2' ? ['route', 'notes'] : ['notes', 'route'];
        expect(JSON.parse(String(grid))).toEqual(
          gridFields.map((id) => {
            const p = id === 'notes' ? r.notePlacement : r.routePlacement;
            return {
              id,
              row: p ? String(p.row) : 'auto',
              col: p ? String(p.column) : 'auto',
              span: p ? 'span ' + p.span : 'auto',
            };
          }),
        );
        await approve(f, second, 'Done');
        const url = 'workflow/instances/' + c.root + '/task-types/' + owner.id + '/more-info';
        const read = () => f.api<TaskTypeMoreInfo>(url);
        await expect.poll(read).toMatchObject({
          state: 'Historical',
          executionStatus: 'Completed',
          sections: captured.sections,
        });
        const historical = await read();
        const finished = activity(await detail(c), 'owner')!;
        expect(finished.moreInfo).toEqual(historical);
        expect(finished.isCurrentTaskType).toBe(false);
        expect(finished.currentSteps).toEqual([]);
        return { url, value: historical };
      };
      for (const [index, release] of releases.entries()) {
        // A second release manager publishes v3 and operates the outstanding work items.
        if (index === 3) {
          await browser.locator('a[title="Sign out"]').click();
          await login();
          await addCurrentReviewer(f.api, f.group.id);
          for (const { c, id, before } of pending) {
            const active = await detail(c);
            expect(active.tree.find((run) => run.id === c.root)!.status).toBe('Running');
            if (before) expect(await workInfo(f, id)).toEqual(before);
            else {
              expect(activity(active, 'owner')).toBeUndefined();
              expect(
                active.history.some(
                  (h) => h.type === 'TransitionTaken' && h.nodeKey === branches[0] + '->join',
                ),
              ).toBe(true);
              expect(active.history.filter((h) => h.type === 'JoinCompleted')).toHaveLength(0);
            }
          }
        }
        if (index) f = await cloneRelease(f);
        await publishRelease(browser, f, intake, release);
        expect((await f.api<{ versionNumber: number }>(f.parentPath)).versionNumber).toBe(
          index + 1,
        );
        const start = async () => ({
          f,
          release,
          root: await startOwnedTree(f, release.name + ' ' + randomUUID()),
        });
        const c = await start();
        await assertPin(f, c.root, f.parent.versionId);
        await approve(f, await taskAt(c, branches[0]), 'Intake first');
        const remaining = await taskAt(c, branches[1]);
        if (index === 0) {
          pending.push({ c, id: remaining });
          continue;
        }
        await approve(f, remaining, 'Intake second');
        const id = await taskAt(c, 'a');
        const before = await workInfo(f, id);
        assertLayout(before, release);
        pending.push({ c, id, before });
        if (index === 1) {
          await f.api('v1/lookups/activity-statuses/' + retired.value.id + '/status', 'PUT', {
            isActive: false,
          });
          const historical = await start();
          for (const key of branches)
            await approve(f, await taskAt(historical, key), 'After deactivation');
          past = await finishOwner(historical, await taskAt(historical, 'a'));
        }
      }
      expect(await f.api(past!.url)).toEqual(past!.value);
      for (const { c, id, before } of pending) {
        if (before) expect(await workInfo(f, id)).toEqual(before);
        else await approve(f, id, 'Release legacy join');
        await finishOwner(c, before ? id : await taskAt(c, 'a'));
      }
    },
  );
}
