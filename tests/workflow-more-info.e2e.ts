import { test } from '@e2e-dev/web';
import { credentials, expect } from 'e2e';
import { randomUUID } from 'node:crypto';
import { activeTasks, type Task } from './support/activity-forms.js';
import { designerAccounts } from './support/designer-accounts.js';
import {
  createDesignerFoundation,
  xmlAttribute,
  type DesignerVersion,
} from './support/designer-foundation.js';
import {
  publishOwnedTree,
  startOwnedTree,
  type MappingFixture,
} from './support/mapping-runtime.js';
import type { MoreInfoLayout } from '../frontend/src/app/features/workflow/more-info/more-info.models.js';
import { tenantApi, tenantB } from './support/tenant-security.js';

const accounts = designerAccounts('more-info');

test('opens steps and More Info with an unfinished sibling and preserves diagram edits on reload', async ({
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
  const fixture = await createDesignerFoundation(browser);
  await app.open('/admin/' + fixture.parentPath + '/designer?editor=guided');
  await screen.getByRole('button', 'Continue to Task Types').click();
  await screen.getByRole('button', 'Add Task Type', { exact: true }).click();
  await screen.getByRole('button', 'Close configuration').click();
  await expect(screen.getByText('Choose a Task Type', { exact: true })).toBeVisible();
  await screen.getByRole('button', 'Continue to Steps and events').click();
  await expect(screen.getByRole('heading', 'Steps and events', { exact: true })).toBeVisible();
  await expect(screen.getByText('Next · Other Step', { exact: true })).toBeVisible();
  await expect(screen.getByText('Choose a Task Type in settings to add steps.')).toBeVisible();
  const openChild = screen.getByRole('button', 'Open in Designer', { exact: true });
  await openChild.press('Enter');
  const child = screen.getByRole('dialog', 'Owner Task Type — child workflow');
  await expect(child.getByRole('button', 'Select Origin Step', { exact: true })).toBeVisible();
  await child.getByRole('button', 'Close child workflow', { exact: true }).press('Enter');
  await expect
    .poll(() => browser.evaluate(() => document.activeElement?.textContent?.trim() ?? ''))
    .toBe('Open in Designer');
  await screen.getByRole('button', /^Task Types\b/).click();
  await screen.getByRole('button', 'Remove Task Type').first().click();
  const confirmation = screen.getByRole('alertdialog');
  await expect(confirmation).toContainText('Connections removed · 2');
  await confirmation.getByRole('button', 'Cancel').click();
  await screen.getByRole('button', 'Configure More Info').click();
  await expect(screen.getByTestId('more-info-editor')).toBeVisible();
  await screen.getByRole('button', 'Back to Task Types', { exact: true }).click();
  await expect(screen.getByRole('button', 'Open steps', { exact: true })).toBeVisible();
  await screen.getByRole('button', 'Open workflow diagram').click();
  await screen.getByRole('button', 'Select Owner Task Type', { exact: true }).click();
  const properties = screen.getByRole('dialog', 'Owner Task Type', { exact: true });
  await properties.getByRole('button', /^Identity/).click();
  await properties.getByLabel('Name', { exact: true }).fill('Edited owner');
  const renamed = screen.getByRole('dialog', 'Edited owner', { exact: true });
  await renamed.getByRole('button', /^Child workflow Build/).click();
  await renamed.getByRole('button', 'More Info', { exact: true }).click();
  await expect(screen.getByRole('heading', 'Task Type More Info · Edited owner')).toBeVisible();
  await screen.getByRole('button', 'Save More Info', { exact: true }).click();
  await browser.reload();
  await screen.getByRole('button', 'Continue to Task Types').click();
  await expect(browser.locator('.authoring-list li strong').first()).toHaveText('Edited owner');
  await expect(screen.getByText('Choose a Task Type', { exact: true })).toBeVisible();
  await screen.getByRole('button', 'Remove Task Type').last().click();
  await screen.getByRole('alertdialog').getByRole('button', 'Delete', { exact: true }).click();
  await expect(screen.getByText('Choose a Task Type', { exact: true })).toHaveCount(0);
  await screen.getByRole('button', 'Save draft', { exact: true }).click();
  await expect
    .poll(async () => (await fixture.api<DesignerVersion>(fixture.parentPath)).activities.length)
    .toBe(3);
  const parent = await fixture.api<DesignerVersion>(fixture.parentPath);
  const owner = parent.activities.find((activity) => activity.nodeKey === 'owner')!;
  expect(JSON.parse(owner.configurationJson).versionId).toBe(fixture.draft.versionId);
  await fixture.api(
    'workflow/workspace/children',
    'POST',
    {
      parentVersionId: fixture.parent.versionId,
      nodeKey: 'owner',
      expectedRevision: 'stale-revision',
    },
    409,
  );
  await browser.evaluate(() => {
    localStorage.setItem('nwfm_locale', 'ar');
    return true;
  });
  await browser.reload();
  await screen.getByRole('button', /^الخطوات والأحداث/).click();
  await expect(screen.getByText('التالي · Other Step', { exact: true })).toBeVisible();
  await expect(screen.getByRole('button', 'فتح في المصمم', { exact: true })).toBeVisible();
});

test('four Task Type executions retain their own configured values after the workflow completes', async ({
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
  const fixture = await createDesignerFoundation(browser);
  await app.open('/admin/' + fixture.parentPath + '/designer?editor=guided');
  await expect(screen.getByRole('heading', 'Workflow setup', { exact: true })).toBeVisible();
  await screen.getByRole('button', 'Continue to Task Types').click();
  await screen.getByRole('button', 'Configure More Info').click();
  const editor = screen.getByTestId('more-info-editor');
  await editor.getByRole('button', 'Add section').click();
  await editor.getByLabel('Section name (English)').fill('Inspection');
  await editor.getByLabel('Section name (Arabic)').fill('التفتيش');
  await editor.getByRole('button', 'Add field').click();
  await editor.getByLabel('Find a field').fill('Origin Step');
  await editor.getByRole('button', /Current workflow tree.*Origin Step.*Notes/i).click();
  await editor.getByRole('button', 'Place in row 1, column 1', { exact: true }).press('Enter');
  const move = editor.getByRole('button', 'Move widget Notes', { exact: true });
  await move.press('Enter');
  await editor.getByRole('button', 'Place in row 2, column 3', { exact: true }).press('Enter');
  await browser.evaluate(() => {
    const handle = document.querySelector<HTMLButtonElement>('[data-widget] [draggable]')!;
    return handle.dispatchEvent(
      new DragEvent('dragstart', { bubbles: true, dataTransfer: new DataTransfer() }),
    );
  });
  await expect(
    editor.getByRole('button', 'Place in row 1, column 5', { exact: true }),
  ).toBeEnabled();
  await browser.evaluate(() => {
    const slot = document.querySelector<HTMLButtonElement>('[data-slot="1-5"]')!;
    return slot.dispatchEvent(
      new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() }),
    );
  });
  await editor.getByLabel('Field label (English)').fill('First inspection note');
  await editor.getByLabel('Field label (Arabic)').fill('ملاحظة التفتيش الأولى');
  await expect(editor).toContainText(/Origin Step.*Notes/);
  await editor.getByText('Section actions', { exact: true }).click();
  await editor.getByRole('button', 'Remove section', { exact: true }).click();
  const removal = editor.getByRole('group', 'Confirm section removal');
  await expect(removal).toContainText('First inspection note');
  await removal.getByRole('button', 'Cancel').click();
  await editor.getByRole('button', 'Preview More Info').click();
  const preview = screen.getByTestId('more-info-preview');
  await expect(preview).toContainText('First inspection note');
  const column = () =>
    browser.evaluate(() => {
      const widget = document.querySelector<HTMLElement>(
        '[data-testid=more-info-preview] [data-widget]',
      )!;
      return getComputedStyle(widget).gridColumnStart;
    });
  await expect.poll(column).toBe('5');
  await preview.getByRole('button', 'العربية').click();
  await expect(preview).toContainText('ملاحظة التفتيش الأولى');
  await expect.poll(column).toBe('5');
  await preview.getByRole('button', 'Narrow preview').click();
  await expect.poll(column).toBe('auto');
  await preview.getByRole('button', 'English').click();
  await preview.getByRole('button', 'Show waiting state').click();
  await expect(preview).toContainText('Waiting for source data');
  await editor.getByRole('button', 'Return to editor').click();
  await editor.getByRole('button', 'Add section').click();
  await editor.getByLabel('Section name (English)').last().fill('Temporary');
  await editor.getByText('Section actions', { exact: true }).last().click();
  await editor.getByRole('button', 'Remove section', { exact: true }).last().click();
  await editor.getByRole('button', 'Confirm removal', { exact: true }).click();
  await expect(editor.getByLabel('Section name (English)')).toHaveCount(1);
  await screen.getByRole('button', 'Save More Info', { exact: true }).click();
  await expect(editor).toHaveCount(0);
  await screen.getByRole('button', 'Continue to review').click();
  await expect(screen.getByRole('heading', 'Review & publish', { exact: true })).toBeVisible();
  await expect(screen.getByRole('button', 'Check draft', { exact: true })).toBeVisible();
  await expect
    .poll(
      async () =>
        JSON.parse((await fixture.api<DesignerVersion>(fixture.parentPath)).workspaceJson)
          .taskTypeMoreInfo?.owner,
    )
    .toMatchObject({
      sections: [
        {
          labelEn: 'Inspection',
          labelAr: 'التفتيش',
          fields: [
            {
              labelEn: 'First inspection note',
              labelAr: 'ملاحظة التفتيش الأولى',
              placement: { row: 1, column: 5, span: 2 },
              source: {
                kind: 'FormField',
                nodeKey: 'a',
                fieldKey: 'notes',
                formId: fixture.forms[0].id,
              },
            },
          ],
        },
      ],
    });

  const laterStages = await addTaskTypes(fixture);
  await publishOwnedTree(fixture);
  const instance = await startOwnedTree(fixture);
  const detail = () =>
    fixture.api<{
      tree: {
        id: string;
        status: string;
        activities: { id: string; name: string; status: string; tasks: { task: Task }[] }[];
      }[];
    }>('workflow/workspace/instances/' + instance);
  const tasks = async () => activeTasks(await detail());
  await expect.poll(async () => (await tasks()).length).toBe(1);
  const first = (await tasks())[0];
  interface TaskTypeInfo {
    state: string;
    executionStatus: string;
    taskTypeId: string;
    taskTypeExecutionId: string;
    taskTypeNodeKey: string;
    sections: { titleEn: string; fields: { labelEn: string; state: string; value?: string }[] }[];
  }
  const owner = (await detail()).tree
    .find((execution) => execution.id === instance)!
    .activities.find((activity) => activity.name === 'Owner Task Type')!;
  const endpoint = `workflow/instances/${instance}/task-types/${owner.id}/more-info`;
  const listEndpoint = `workflow/instances/${instance}/task-types/more-info`;
  const read = () => fixture.api<TaskTypeInfo>(endpoint);
  const original = await read();
  expect(original).toMatchObject({
    state: 'Active',
    taskTypeId: fixture.type.id,
    taskTypeExecutionId: owner.id,
    sections: [
      { titleEn: 'Inspection', fields: [{ labelEn: 'First inspection note', state: 'Missing' }] },
    ],
  });
  const note = 'Site inspection ' + randomUUID();
  const claimed = await fixture.api<{ formVisitId: string }>(
    'workflow/work-items/' + first.id + '/claim',
    'POST',
  );
  await fixture.api(
    'workflow/workspace/tasks/' + first.id + '/actions',
    'POST',
    {
      requestId: randomUUID(),
      action: 'APPROVE',
      formVisitId: claimed.formVisitId,
      formValues: { route: 'NEXT', notes: note },
    },
    204,
  );
  await expect.poll(async () => (await tasks()).filter((t) => t.id !== first.id).length).toBe(1);
  const second = (await tasks()).find((t) => t.id !== first.id)!;
  const captured = await read();
  expect(captured).toMatchObject({
    state: 'Active',
    sections: [
      {
        titleEn: 'Inspection',
        fields: [
          {
            labelEn: 'First inspection note',
            state: 'Available',
            value: note,
            placement: { row: 1, column: 5, span: 2 },
          },
        ],
      },
    ],
  });
  expect(await fixture.api('workflow/work-items/' + first.id + '/task-type-more-info')).toEqual(
    captured,
  );
  expect(await fixture.api('workflow/work-items/' + second.id + '/task-type-more-info')).toEqual(
    captured,
  );
  await app.open('/org/workflow/tasks/' + second.id);
  await screen.getByRole('tab', 'Task Type More Info', { exact: true }).click();
  const panel = screen.getByTestId('more-info-snapshot');
  await expect(panel.getByRole('heading', 'Inspection')).toBeVisible();
  await expect(panel).toContainText('First inspection note');
  await expect(panel).toContainText(note);

  const otherTenant = credentials.user('securityAdmin');
  await app.open(tenantB.origin + '/login');
  await screen.getByLabel('Username').fill(otherTenant.username);
  await screen.getByLabel('Password').fill(otherTenant.password);
  await screen.getByRole('button', 'Sign in').click();
  await expect(screen.getByRole('link', 'New Instance', { exact: false })).toBeVisible();
  await tenantApi(browser)(endpoint, 404);
  await tenantApi(browser)(listEndpoint, 404);

  await app.open('/org/workflow/tasks/' + second.id);
  await expect(screen.getByRole('tab', 'Task Type More Info', { exact: true })).toBeVisible();
  const claimedSecond = await fixture.api<{ formVisitId: string }>(
    'workflow/work-items/' + second.id + '/claim',
    'POST',
  );
  await fixture.api(
    'workflow/workspace/tasks/' + second.id + '/actions',
    'POST',
    {
      requestId: randomUUID(),
      action: 'APPROVE',
      formVisitId: claimedSecond.formVisitId,
      formValues: { route: 'NEXT', notes: 'Second step' },
    },
    204,
  );
  const historical = {
    state: 'Historical',
    executionStatus: 'Completed',
    taskTypeExecutionId: owner.id,
    sections: captured.sections,
  };
  await expect.poll(read).toMatchObject(historical);
  expect((await fixture.api<TaskTypeInfo[]>(listEndpoint))[0]).toMatchObject(historical);
  let previousTask = second.id;
  for (const stage of laterStages) {
    await expect
      .poll(async () => (await tasks()).filter((task) => task.id !== previousTask).length)
      .toBe(1);
    const task = (await tasks()).find((row) => row.id !== previousTask)!;
    previousTask = task.id;
    const claim = await fixture.api<{ formVisitId: string }>(
      'workflow/work-items/' + task.id + '/claim',
      'POST',
    );
    await fixture.api(
      'workflow/workspace/tasks/' + task.id + '/actions',
      'POST',
      {
        requestId: randomUUID(),
        action: 'APPROVE',
        formVisitId: claim.formVisitId,
        formValues: { route: 'NEXT', notes: stage.note },
      },
      204,
    );
  }
  await expect
    .poll(async () => (await detail()).tree.find((run) => run.id === instance)?.status)
    .toBe('Completed');
  const history = await fixture.api<TaskTypeInfo[]>(listEndpoint);
  expect(history).toMatchObject([
    historical,
    ...laterStages.map(({ key, title, note }) => ({
      state: 'Historical',
      executionStatus: 'Completed',
      taskTypeNodeKey: key,
      taskTypeId: fixture.type.id,
      sections: [{ titleEn: title, fields: [{ state: 'Available', value: note }] }],
    })),
  ]);
  expect(new Set(history.map((visit) => visit.taskTypeExecutionId)).size).toBe(4);
  for (const visit of history) {
    expect(
      await fixture.api(
        `workflow/instances/${instance}/task-types/${visit.taskTypeExecutionId}/more-info`,
      ),
    ).toEqual(visit);
  }
  const historicWorkItem = await fixture.api(
    'workflow/work-items/' + first.id + '/task-type-more-info',
  );
  expect(historicWorkItem).toMatchObject(historical);
  await app.open('/admin/workflow/instances/' + instance);
  const sections = screen.getByRole('button', 'More Info', { exact: true });
  await expect(sections).toHaveCount(4);
  await sections.first().click();
  await expect(screen.getByTestId('more-info-snapshot')).toContainText(note);
});

async function addTaskTypes(fixture: MappingFixture) {
  const keys = ['owner', 'review', 'verification', 'handover'];
  const stages = keys
    .slice(1)
    .map((key) => ({ key, title: `${key} notes`, note: `Result for ${key}` }));
  const parent = await fixture.api<DesignerVersion>(fixture.parentPath);
  const settings = JSON.parse(parent.workspaceJson) as {
    taskTypeMoreInfo: Record<string, MoreInfoLayout>;
  };
  const configs = Object.fromEntries(
    keys.map((key) => [
      key,
      {
        taskTypeId: fixture.type.id,
        departmentCode: '10',
        fieldActivityCode: 'ISOLATION',
      },
    ]),
  );
  const node = (key: string, type: string, name: string, configuration: object = {}) =>
    `<Activity nodeKey="${key}" type="${type}" name="${name}" configurationJson="${xmlAttribute(configuration)}"/>`;
  const xml = (workspace: unknown, activities: string[], sequence: string[]) =>
    `<Workflow xmlns="https://privora.io/workflow/v1" workspaceJson="${xmlAttribute(workspace)}">
      <Activities>${activities.join('')}</Activities><Transitions>${sequence
        .slice(1)
        .map(
          (to, index) => `<Transition key="edge-${index}" from="${sequence[index]}" to="${to}"/>`,
        )
        .join('')}</Transitions></Workflow>`;
  const start = node('start', 'Start', 'Start');
  const end = node('end', 'End', 'End');
  const saveParent = async () => {
    const current = await fixture.api<DesignerVersion>(fixture.parentPath);
    await fixture.api(fixture.parentPath + '/xml', 'PUT', {
      expectedRevision: current.revision,
      xmlContent: xml(
        settings,
        [
          start,
          ...keys.map((key) =>
            node(key, 'MainActivity', key === 'owner' ? 'Owner Task Type' : key, configs[key]),
          ),
          end,
        ],
        ['start', ...keys, 'end'],
      ),
    });
  };

  await saveParent();
  const origin = await fixture.api<DesignerVersion>(fixture.path);
  const stepConfig = origin.activities.find(({ nodeKey }) => nodeKey === 'a')!.configurationJson;
  const step = `<Activity nodeKey="a" type="UserTask" name="Origin Step" assignmentGroupId="${fixture.group.id}" configurationJson="${xmlAttribute(JSON.parse(stepConfig))}"><Outcomes><Outcome key="APPROVE" name="Accept" isDefault="true"/><Outcome key="REJECT" name="Reject" requiresComment="true"/></Outcomes></Activity>`;
  for (const { key, title } of stages) {
    const child = await fixture.api<{ id: string; definitionKey: string; versionId: string }>(
      'workflow/workspace/children',
      'POST',
      { parentVersionId: fixture.parent.versionId, nodeKey: key },
    );
    const path = `workflow/definitions/${child.id}/versions/${child.versionId}`;
    const version = await fixture.api<DesignerVersion>(path);
    await fixture.api(path + '/xml', 'PUT', {
      expectedRevision: version.revision,
      xmlContent: xml(JSON.parse(version.workspaceJson), [start, step, end], ['start', 'a', 'end']),
    });
    await fixture.api(path + '/publish', 'POST', {});
    Object.assign(configs[key], { definitionKey: child.definitionKey, versionId: child.versionId });
    const layout = settings.taskTypeMoreInfo.owner;
    settings.taskTypeMoreInfo[key] = {
      ...layout,
      sections: layout.sections.map((section) => ({
        ...section,
        labelEn: title,
        fields: section.fields.map((field) => ({
          ...field,
          source: {
            ...field.source,
            workflowDefinitionId: child.id,
            workflowVersionId: child.versionId,
          },
        })),
      })),
    };
  }
  await saveParent();
  return stages;
}
