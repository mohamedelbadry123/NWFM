import { test } from '@e2e-dev/web';
import { expect } from 'e2e';
import { designerAccounts } from './support/designer-accounts.js';
import { randomUUID } from 'node:crypto';
import { publishOwnedTree, startOwnedTree } from './support/mapping-runtime.js';
import { apiFor } from './support/activity-forms.js';
import {
  createDesignerFoundation,
  xmlAttribute,
  type DesignerVersion,
} from './support/designer-foundation.js';

const accounts = designerAccounts('status-lookups');

test('Lookups manages independent bilingual Activity, Task Type and Step status lists', async ({
  app,
  browser,
  screen,
}) => {
  const user = accounts.next();
  await app.open('/login');
  await screen.getByLabel('Username').fill(user.username);
  await screen.getByLabel('Password').fill(user.password);
  await screen.getByRole('button', 'Sign in').click();
  await expect(screen.getByRole('link', 'Workflows', { exact: true })).toBeVisible();
  await app.open('/lookups');

  const api = apiFor(browser);
  const code = 'E2E' + randomUUID().replaceAll('-', '').slice(0, 10).toUpperCase();
  const categories = [
    { tab: 'Activity Statuses', path: 'activity-statuses', ar: 'حالة النشاط' },
    { tab: 'Task Type Statuses', path: 'task-type-statuses', ar: 'حالة نوع المهمة' },
    { tab: 'Step Statuses', path: 'step-statuses', ar: 'حالة الخطوة' },
  ];
  const search = (path: string, activeOnly = false) =>
    api<{
      value: { items: { code: string; nameEn: string; nameAr: string; isActive: boolean }[] };
    }>('v1/lookups/' + path + '?searchTerm=' + code + (activeOnly ? '&isActive=true' : ''));
  for (const category of categories) {
    await screen.getByRole('tab', category.tab, { exact: true }).click();
    await screen.getByRole('button', 'New item', { exact: true }).click();
    const dialog = screen.getByRole('dialog', 'New item');
    await expect(dialog).toBeVisible();
    await browser.locator('[role="dialog"] input[formcontrolname="code"]').fill(code);
    await browser.locator('[role="dialog"] input[formcontrolname="nameEn"]').fill(category.tab);
    await browser.locator('[role="dialog"] input[formcontrolname="nameAr"]').fill(category.ar);
    await dialog.getByRole('button', 'Save', { exact: true }).click();
    await expect(dialog).toBeHidden();
    const result = await search(category.path, true);
    expect(result.value.items).toHaveLength(1);
    expect(result.value.items[0]).toMatchObject({
      code,
      nameEn: category.tab,
      nameAr: category.ar,
      isActive: true,
    });
  }

  // The same code has a separate lifecycle in each list.
  await screen.getByPlaceholder('Search').fill(code);
  await screen.getByRole('button', 'Search', { exact: true }).click();
  const row = screen.getByRole('row', new RegExp(code));
  await expect(row).toContainText('Step Statuses');
  await row.getByRole('button').first().click();
  const edit = screen.getByRole('dialog', 'Edit');
  await expect(edit).toBeVisible();
  await browser.locator('[role="dialog"] input[formcontrolname="nameEn"]').fill('Reviewed');
  await browser.locator('[role="dialog"] input[formcontrolname="nameAr"]').fill('تمت المراجعة');
  await edit.getByRole('button', 'Save', { exact: true }).click();
  await expect(row).toContainText('Reviewed');
  await row.getByRole('button').last().click();
  await expect(row).toContainText('Inactive');
  expect((await search('step-statuses')).value.items[0]).toMatchObject({
    nameEn: 'Reviewed',
    nameAr: 'تمت المراجعة',
    isActive: false,
  });
  expect((await search('step-statuses', true)).value.items).toHaveLength(0);
  for (const category of categories.slice(0, 2)) {
    expect((await search(category.path, true)).value.items[0]).toMatchObject({
      nameEn: category.tab,
      nameAr: category.ar,
      isActive: true,
    });
  }
});

test('status selections persist independently on the activity, task type and child step', async ({
  app,
  browser,
  screen,
}) => {
  const admin = accounts.next();
  await app.open('/login');
  await screen.getByLabel('Username').fill(admin.username);
  await screen.getByLabel('Password').fill(admin.password);
  await screen.getByRole('button', 'Sign in').click();
  await expect(screen.getByRole('link', 'Workflows', { exact: true })).toBeVisible();

  const fixture = await createDesignerFoundation(browser);
  const suffix = randomUUID().slice(0, 8).toUpperCase();
  const activity = 'ACT' + suffix;
  const task = 'TASK' + suffix;
  const step = 'STEP' + suffix;
  for (const [path, code] of [
    ['activity-statuses', activity],
    ['task-type-statuses', task],
    ['step-statuses', step],
  ]) {
    await fixture.api('v1/lookups/' + path, 'POST', { code, nameEn: code, nameAr: code }, 201);
  }

  const openActivity = async () => {
    await app.open('/admin/' + fixture.parentPath + '/designer');
    const summary = browser.locator('details.designer-settings > summary');
    await expect(summary).toBeVisible();
    if ((await browser.locator('details.designer-settings[open]').count()) === 0) {
      await summary.click();
    }
    return screen.getByRole('combobox', /^Initial Activity status/i);
  };
  const openTaskType = async () => {
    await screen.getByRole('button', 'Select Owner Task Type', { exact: true }).press('Enter');
    return screen.getByRole('combobox', /^Task Type status/i);
  };
  const openStep = async () => {
    await app.open('/admin/' + fixture.path + '/designer');
    await screen.getByRole('button', 'Select Origin Step', { exact: true }).press('Enter');
    return screen.getByRole('combobox', /^Step status/i);
  };
  const savedNode = async (path: string, key: string) => {
    const version = await fixture.api<DesignerVersion>(path);
    const node = version.activities.find((activity) => activity.nodeKey === key);
    return JSON.parse(node?.configurationJson || '{}');
  };

  const activitySelect = await openActivity();
  await activitySelect.selectOption({ value: activity });
  await expect
    .poll(async () =>
      JSON.parse((await fixture.api<DesignerVersion>(fixture.parentPath)).workspaceJson),
    )
    .toMatchObject({ activityStatusCode: activity });
  const taskSelect = await openTaskType();
  await taskSelect.selectOption({ value: task });
  await expect
    .poll(() => savedNode(fixture.parentPath, 'owner'))
    .toMatchObject({ taskTypeStatusCode: task });
  await screen
    .getByRole('combobox', 'Activity status on Task Type entry', { exact: true })
    .selectOption({ value: 'IN_PROGRESS' });
  await expect
    .poll(() => savedNode(fixture.parentPath, 'owner'))
    .toMatchObject({ activityStatusCode: 'IN_PROGRESS' });
  await app.open('/admin/' + fixture.parentPath + '/designer');
  await screen
    .getByRole('button', /^Select connection from Start to Owner Task Type/)
    .press('Enter');
  const override = screen.getByRole('combobox', 'Activity status override', { exact: true });
  await override.selectOption({ value: activity });
  await expect
    .poll(
      async () =>
        JSON.parse((await fixture.api<DesignerVersion>(fixture.parentPath)).workspaceJson)
          .businessStatusRules,
    )
    .toMatchObject({ schemaVersion: 1, transitions: { entry: { activityStatusCode: activity } } });
  const stepSelect = await openStep();
  await stepSelect.selectOption({ value: step });
  await expect.poll(() => savedNode(fixture.path, 'a')).toMatchObject({ stepStatusCode: step });

  await expect(await openActivity()).toHaveValue(activity);
  await expect(await openTaskType()).toHaveValue(task);
  await expect(await openStep()).toHaveValue(step);

  await publishOwnedTree(fixture);
  const first = await startOwnedTree(fixture);
  const catalog = await fixture.api<{ value: { items: { id: string; code: string }[] } }>(
    'v1/lookups/activity-statuses?searchTerm=' + activity,
  );
  const retired = catalog.value.items.find((item) => item.code === activity)!;
  await fixture.api('v1/lookups/activity-statuses/' + retired.id + '/status', 'PUT', {
    isActive: false,
  });
  const second = await startOwnedTree(fixture, fixture.name + ' after retirement');
  expect(second).not.toBe(first);
  const clone = await fixture.api<{ id: string }>(fixture.parentPath + '/clone', 'POST', {}, 201);
  const clonePath = 'workflow/definitions/' + fixture.parent.definitionId + '/versions/' + clone.id;
  const validation = await fixture.api<{ errors: { code: string }[] }>(
    clonePath + '/validate',
    'POST',
    {},
  );
  expect(validation.errors.some((e) => e.code === 'BUSINESS_STATUS_INVALID')).toBe(true);
  await fixture.api(clonePath + '/publish', 'POST', {}, 400);
});

test('an active v1 request keeps its own parent and child rules after publishing v2', async ({
  app,
  browser,
  screen,
}) => {
  const admin = accounts.next();
  await app.open('/login');
  await screen.getByLabel('Username').fill(admin.username);
  await screen.getByLabel('Password').fill(admin.password);
  await screen.getByRole('button', 'Sign in').click();
  await expect(screen.getByRole('link', 'Workflows', { exact: true })).toBeVisible();

  const fixture = await createDesignerFoundation(browser);
  const configure = async (path: string, settings: object, nodes: Record<string, object>) => {
    const version = await fixture.api<DesignerVersion>(path);
    let xml = (await fixture.api<string>(path + '/xml')).replace(
      /workspaceJson="[^"]*"/,
      () =>
        'workspaceJson="' +
        xmlAttribute({ ...JSON.parse(version.workspaceJson), ...settings }) +
        '"',
    );
    for (const [key, defaults] of Object.entries(nodes)) {
      const prior = version.activities.find((a) => a.nodeKey === key)!;
      const pattern = new RegExp(
        '(<Activity\\b[^>]*nodeKey="' + key + '"[^>]*configurationJson=")[^"]*(")',
      );
      xml = xml.replace(
        pattern,
        (_, opening, closing) =>
          opening + xmlAttribute({ ...JSON.parse(prior.configurationJson), ...defaults }) + closing,
      );
    }
    await fixture.api(path + '/xml', 'PUT', {
      xmlContent: xml,
      expectedRevision: version.revision,
    });
  };
  const configureParent = (path: string, entry: string) =>
    configure(
      path,
      {
        activityStatusCode: 'NEW',
        businessStatusRules: {
          schemaVersion: 1,
          transitions: { entry: { activityStatusCode: entry } },
        },
      },
      { owner: { activityStatusCode: 'IN_PROGRESS', taskTypeStatusCode: 'PENDING' } },
    );
  const configureChild = (
    path: string,
    activityStatusCode: string,
    taskTypeStatusCode: string,
    stepStatusCode: string,
  ) =>
    configure(
      path,
      {
        businessStatusRules: {
          schemaVersion: 1,
          transitions: { next: { activityStatusCode, taskTypeStatusCode } },
        },
      },
      { a: { stepStatusCode: 'READY' }, b: { stepStatusCode } },
    );
  await configureParent(fixture.parentPath, 'AWAITING_REVIEW');
  await configureChild(fixture.path, 'CORRECTION_REQUIRED', 'BLOCKED', 'BLOCKED');
  await publishOwnedTree(fixture);
  const original = await startOwnedTree(fixture);

  const clone = async (path: string) => {
    const { id } = await fixture.api<{ id: string }>(path + '/clone', 'POST', {}, 201);
    return { id, path: path.slice(0, path.lastIndexOf('/') + 1) + id };
  };
  const parent = await clone(fixture.parentPath);
  const child = await clone(fixture.path);
  await configureParent(parent.path, 'IN_PROGRESS');
  await configureChild(child.path, 'COMPLETED', 'COMPLETED', 'IN_PROGRESS');
  await publishOwnedTree({
    ...fixture,
    parentPath: parent.path,
    path: child.path,
    draft: { ...fixture.draft, versionId: child.id },
  });
  const replacement = await startOwnedTree(fixture, fixture.name + ' v2');

  type Detail = {
    tree: {
      businessStatus?: { code: string };
      activities: {
        nodeKey: string;
        businessStatus?: { code: string };
        tasks: { task: { id: string } }[];
      }[];
    }[];
    history: { type: string; payloadJson: string }[];
  };
  for (const [id, entry, result, task, step, label, childVersion] of [
    [
      original,
      'AWAITING_REVIEW',
      'CORRECTION_REQUIRED',
      'BLOCKED',
      'BLOCKED',
      'Correction Required',
      fixture.draft.versionId,
    ],
    [replacement, 'IN_PROGRESS', 'COMPLETED', 'COMPLETED', 'IN_PROGRESS', 'Completed', child.id],
  ]) {
    const read = () => fixture.api<Detail>('workflow/workspace/instances/' + id);
    const before = await read();
    expect(before.tree[0].businessStatus?.code).toBe(entry);
    const origin = before.tree.flatMap((run) => run.activities).find((a) => a.nodeKey === 'a')!;
    expect(origin.businessStatus?.code).toBe('READY');
    const itemId = origin.tasks[0].task.id;
    const claimed = await fixture.api<{ formVisitId: string }>(
      'workflow/work-items/' + itemId + '/claim',
      'POST',
    );
    await fixture.api(
      'workflow/workspace/tasks/' + itemId + '/actions',
      'POST',
      {
        requestId: randomUUID(),
        action: 'APPROVE',
        formVisitId: claimed.formVisitId,
        formValues: { route: 'NEXT', notes: 'Version check' },
      },
      204,
    );
    await expect.poll(async () => (await read()).tree[0].businessStatus?.code).toBe(result);
    const after = await read();
    const activities = after.tree.flatMap((run) => run.activities);
    expect(activities.find((a) => a.nodeKey === 'owner')?.businessStatus?.code).toBe(task);
    expect(activities.find((a) => a.nodeKey === 'b')?.businessStatus?.code).toBe(step);
    const changes = after.history
      .filter((h) => h.type === 'BusinessStatusChanged')
      .map((h) => JSON.parse(h.payloadJson));
    expect(changes.filter((h) => h.transitionKey === 'next' && h.level === 'Activity')).toEqual([
      expect.objectContaining({ versionId: childVersion, previous: entry, current: result }),
    ]);
    await app.open('/admin/workflow/instances/' + id);
    await expect(screen.getByText('Activity status · ' + label, { exact: true })).toBeVisible();
  }
});
