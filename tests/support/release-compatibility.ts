import { expect } from 'e2e';
import type { Browser } from '@e2e-dev/web';
import type {
  MoreInfoField,
  MoreInfoPlacement,
  MoreInfoSourceChoice,
} from '../../frontend/src/app/features/workflow/more-info/more-info.models.js';
import { xmlAttribute, type DesignerVersion } from './designer-foundation.js';
import { publishOwnedTree, type MappingFixture } from './mapping-runtime.js';

export interface Release {
  name: string;
  entry?: string;
  result?: string;
  task?: string;
  step?: string;
  label: string;
  notePlacement?: MoreInfoPlacement;
  routePlacement?: MoreInfoPlacement;
  extraSection: boolean;
}

function node(key: string, type: string, config = {}, name = key, group?: string) {
  const start =
    '<Activity nodeKey="' +
    key +
    '" type="' +
    type +
    '" name="' +
    name +
    '" configurationJson="' +
    xmlAttribute(config) +
    '"';
  return group
    ? start +
        ' assignmentGroupId="' +
        group +
        '"><Outcomes><Outcome key="APPROVE" name="Accept" isDefault="true"/><Outcome key="REJECT" name="Reject" requiresComment="true"/></Outcomes></Activity>'
    : start + '/>';
}

function graph(settings: unknown, nodes: string[], edges: string[][]) {
  return (
    '<Workflow xmlns="https://privora.io/workflow/v1" workspaceJson="' +
    xmlAttribute(settings) +
    '"><Activities>' +
    [node('start', 'Start'), ...nodes, node('end', 'End')].join('') +
    '</Activities><Transitions>' +
    edges
      .map(
        ([key, from, to]) => '<Transition key="' + key + '" from="' + from + '" to="' + to + '"/>',
      )
      .join('') +
    '</Transitions></Workflow>'
  );
}

function mainXml(settings: unknown, intake: object, owner: object) {
  return graph(
    settings,
    [
      node('intake', 'MainActivity', intake),
      node('owner', 'MainActivity', owner, 'Owner Task Type'),
    ],
    [
      ['entry', 'start', 'intake'],
      ['enterOwner', 'intake', 'owner'],
      ['finish', 'owner', 'end'],
    ],
  );
}
function business(f: MappingFixture) {
  return { taskTypeId: f.type.id, departmentCode: '10', fieldActivityCode: 'ISOLATION' };
}
const versionPath = (definition: string, version: string) =>
  'workflow/definitions/' + definition + '/versions/' + version;
export async function createIntake(f: MappingFixture) {
  const parent = await f.api<DesignerVersion>(f.parentPath);
  await f.api(f.parentPath + '/xml', 'PUT', {
    expectedRevision: parent.revision,
    xmlContent: mainXml(parent.workspaceJson, business(f), business(f)),
  });
  const intake = await f.api<{ id: string; versionId: string; definitionKey: string }>(
    'workflow/workspace/children',
    'POST',
    { parentVersionId: f.parent.versionId, nodeKey: 'intake' },
  );
  const path = versionPath(intake.id, intake.versionId);
  const version = await f.api<DesignerVersion>(path);
  const origin = await f.api<DesignerVersion>(f.path);
  const steps = ['left', 'right'].map((key) => {
    const config = JSON.parse(origin.activities.find((a) => a.nodeKey === 'a')!.configurationJson);
    config.formSteps[0].id = key + 'Form';
    return node(key, 'UserTask', config, key, f.group.id);
  });
  const xml = graph(
    version.workspaceJson,
    [
      node('fork', 'ParallelGateway', { routing: { joinNodeKey: 'join', matchMode: 'All' } }),
      ...steps,
      node('join', 'JoinGateway', { routing: { waitFor: 'All', remainingBranches: 'Continue' } }),
    ],
    [
      ['entry', 'start', 'fork'],
      ['forkLeft', 'fork', 'left'],
      ['forkRight', 'fork', 'right'],
      ['leftMet', 'left', 'join'],
      ['rightMet', 'right', 'join'],
      ['finish', 'join', 'end'],
    ],
  );
  await f.api(path + '/xml', 'PUT', { expectedRevision: version.revision, xmlContent: xml });
  expect((await f.api<{ errors: unknown[] }>(path + '/validate', 'POST', {})).errors).toEqual([]);
  await f.api(path + '/publish', 'POST', {});
  return intake;
}

export async function cloneRelease(f: MappingFixture): Promise<MappingFixture> {
  const parent = await f.api<{ id: string }>(f.parentPath + '/clone', 'POST', {}, 201);
  const child = await f.api<{ id: string }>(f.path + '/clone', 'POST', {}, 201);
  return {
    ...f,
    parent: { ...f.parent, versionId: parent.id },
    draft: { ...f.draft, versionId: child.id },
    parentPath: versionPath(f.parent.definitionId, parent.id),
    path: versionPath(f.draft.definitionId, child.id),
  };
}

export async function publishRelease(
  browser: Browser,
  f: MappingFixture,
  intake: Awaited<ReturnType<typeof createIntake>>,
  release: Release,
) {
  const child = await f.api<DesignerVersion>(f.path);
  const childSettings = JSON.parse(child.workspaceJson);
  if (release.result)
    childSettings.businessStatusRules = {
      schemaVersion: 1,
      transitions: {
        next: { activityStatusCode: release.result, taskTypeStatusCode: release.task },
      },
    };
  const steps = ['a', 'b'].map((key) => {
    const cfg = JSON.parse(child.activities.find((a) => a.nodeKey === key)!.configurationJson);
    if (release.step) cfg.stepStatusCode = key === 'a' ? 'READY' : release.step;
    return node(key, 'UserTask', cfg, key + ' ' + release.name);
  });
  await f.api(f.path + '/xml', 'PUT', {
    expectedRevision: child.revision,
    xmlContent: graph(childSettings, steps, [
      ['entry', 'start', 'a'],
      ['next', 'a', 'b'],
      ['finish', 'b', 'end'],
    ]),
  });
  const { sources } = await f.api<{ sources: MoreInfoSourceChoice[] }>(
    f.path + '/mapping/more-info-sources',
  );
  function field(key: string, placement?: MoreInfoPlacement): MoreInfoField {
    const source = sources.find(
      ({ reference: r }) =>
        r.kind === 'FormField' &&
        r.nodeKey === 'a' &&
        r.fieldKey === key &&
        r.workflowVersionId === f.draft.versionId,
    );
    expect(source, 'Source in ' + release.name + ' child: ' + key).toBeDefined();
    return {
      id: key,
      labelEn: key + ' ' + release.name,
      labelAr: key,
      source: source!.reference,
      placement,
    };
  }
  const parent = await f.api<DesignerVersion>(f.parentPath);
  const settings = JSON.parse(parent.workspaceJson);
  const sections = [
    {
      id: 'inspection',
      labelEn: 'Inspection ' + release.name,
      labelAr: 'الفحص',
      fields: [field('notes', release.notePlacement)],
    },
  ];
  if (release.extraSection)
    sections.push({
      id: 'routing',
      labelEn: 'Routing ' + release.name,
      labelAr: 'التوجيه',
      fields: [field('route', release.routePlacement)],
    });
  else sections[0].fields.push(field('route', release.routePlacement));
  settings.taskTypeMoreInfo = { owner: { sections } };
  if (release.entry) {
    settings.activityStatusCode = 'NEW';
    settings.businessStatusRules = {
      schemaVersion: 1,
      transitions: { enterOwner: { activityStatusCode: release.entry } },
    };
  }
  const owner = await f.api<{ definitionKey: string }>(
    'workflow/definitions/' + f.draft.definitionId,
  );
  const xmlContent = mainXml(
    settings,
    { ...business(f), versionId: intake.versionId, definitionKey: intake.definitionKey },
    {
      ...business(f),
      versionId: f.draft.versionId,
      definitionKey: owner.definitionKey,
      ...(release.entry ? { taskTypeStatusCode: 'PENDING' } : {}),
    },
  );
  if (release.name === 'v3') {
    const results = JSON.parse(
      String(
        await browser.evaluate(
          async (input) => {
            const { path, expectedRevision, xml } = JSON.parse(String(input));
            return JSON.stringify(
              await Promise.all(
                ['First editor', 'Second editor'].map(async (name) => {
                  const response = await fetch(path, {
                    method: 'PUT',
                    headers: {
                      Authorization: 'Bearer ' + localStorage.getItem('nwfm_access_token'),
                      'Content-Type': 'application/json',
                    },
                    body: JSON.stringify({
                      expectedRevision,
                      xmlContent: xml.replace('name="start"', 'name="' + name + '"'),
                    }),
                  });
                  return { name, status: response.status };
                }),
              ),
            );
          },
          JSON.stringify({
            path: '/api/' + f.parentPath + '/xml',
            expectedRevision: parent.revision,
            xml: xmlContent,
          }),
        ),
      ),
    ) as { name: string; status: number }[];
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const winner = results.find((r) => r.status === 200)!;
    expect(await f.api<string>(f.parentPath + '/xml')).toContain('name="' + winner.name + '"');
  } else
    await f.api(f.parentPath + '/xml', 'PUT', { expectedRevision: parent.revision, xmlContent });
  await publishOwnedTree(f);
}
