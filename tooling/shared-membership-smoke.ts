import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { DesktopInspector } from './desktop-inspector.ts';
import { waitForInstalledWindow } from './windows-installed-window.ts';

const evidence = await mkdtemp(join(tmpdir(), 'AriadneMembershipSmoke-'));
const profile = join(evidence, 'profile');
const executable = resolve('node_modules/electron/dist/electron.exe');
const entry = resolve('dist/desktop/main.cjs');
const logs: string[] = [];
async function launch() {
  const desktop = await DesktopInspector.launch(
    executable,
    entry,
    profile,
    logs,
  );
  const deadline = performance.now() + 20_000;
  await desktop.initializeApplication(deadline);
  await waitForInstalledWindow(desktop, deadline, () => {});
  return desktop;
}
async function eventually(
  desktop: DesktopInspector,
  expression: string,
  expected: unknown,
) {
  const deadline = Date.now() + 10_000;
  let value: unknown;
  do {
    value = await desktop.renderer(expression);
    if (JSON.stringify(value) === JSON.stringify(expected)) return;
    await delay(50);
  } while (Date.now() < deadline);
  assert.deepEqual(value, expected);
}
async function command<T extends { status: string }>(
  desktop: DesktopInspector,
  expression: string,
): Promise<T> {
  const result = (await desktop.renderer(expression)) as T;
  assert.equal(result.status, 'saved');
  return result;
}
let desktop: DesktopInspector | undefined;
try {
  desktop = await launch();
  const project = await command<{
    status: string;
    container: { itemId: string };
  }>(
    desktop,
    `window.ariadne.executeContainer({kind:'create',containerType:'project',title:'Work',description:'',expectedRevision:0,idempotencyKey:'project'})`,
  );
  const collection = await command<{
    status: string;
    container: { itemId: string };
  }>(
    desktop,
    `window.ariadne.executeContainer({kind:'create',containerType:'collection',title:'Reading',description:'',expectedRevision:0,idempotencyKey:'collection'})`,
  );
  const note = await command<{ status: string; note: { itemId: string } }>(
    desktop,
    `window.ariadne.executeNote({kind:'create',expectedRevision:0,idempotencyKey:'note',title:'Shared note',editor:{formatVersion:1,document:{type:'doc',content:[{type:'paragraph',content:[]}]}}})`,
  );
  const noteId = note.note.itemId;
  for (const [containerId, key] of [
    [project.container.itemId, 'work-add'],
    [collection.container.itemId, 'reading-add'],
  ]) {
    await command(
      desktop,
      `window.ariadne.executeMembership(${JSON.stringify({
        kind: 'add',
        containerId,
        memberId: noteId,
        expectedRevision: 0,
        idempotencyKey: key,
      })})`,
    );
  }
  await command(
    desktop,
    `window.ariadne.executeNote(${JSON.stringify({
      kind: 'save',
      itemId: noteId,
      expectedRevision: 1,
      idempotencyKey: 'edit',
      title: 'Updated in both',
      editor: {
        formatVersion: 1,
        document: {
          type: 'doc',
          content: [
            { type: 'paragraph', content: [{ type: 'text', text: 'durable' }] },
          ],
        },
      },
    })})`,
  );
  for (const containerId of [
    project.container.itemId,
    collection.container.itemId,
  ]) {
    await desktop.renderer(
      `location.hash = '#/containers/${containerId}'; undefined`,
    );
    await eventually(
      desktop,
      'document.querySelector("h1")?.textContent',
      containerId === project.container.itemId ? 'Work' : 'Reading',
    );
    await eventually(
      desktop,
      `document.querySelector('a[href="#/items/${noteId}"]')?.textContent`,
      'Updated in both',
    );
  }
  await desktop.renderer(`location.hash = '#/items/${noteId}'; undefined`);
  await eventually(
    desktop,
    'document.querySelector("#note-title")?.value',
    'Updated in both',
  );
  await command(
    desktop,
    `window.ariadne.executeContainer(${JSON.stringify({
      kind: 'delete',
      itemId: project.container.itemId,
      expectedRevision: 1,
      idempotencyKey: 'delete-project',
    })})`,
  );
  assert.equal(
    (
      (await desktop.renderer(
        `window.ariadne.readContainer('${project.container.itemId}')`,
      )) as { status: string }
    ).status,
    'missing',
  );
  assert.deepEqual(
    await desktop.renderer(
      `window.ariadne.listMembers('${project.container.itemId}')`,
    ),
    [],
  );
  assert.equal(
    (
      (await desktop.renderer(
        `window.ariadne.listMembers('${collection.container.itemId}')`,
      )) as unknown[]
    ).length,
    1,
  );
  await desktop.close();
  desktop = await launch();
  assert.equal(
    (
      (await desktop.renderer(
        `window.ariadne.readContainer('${project.container.itemId}')`,
      )) as { status: string }
    ).status,
    'missing',
  );
  assert.deepEqual(
    await desktop.renderer(
      `window.ariadne.listMembers('${project.container.itemId}')`,
    ),
    [],
  );
  assert.equal(
    (
      (await desktop.renderer(
        `window.ariadne.listMembers('${collection.container.itemId}')`,
      )) as unknown[]
    ).length,
    1,
  );
  assert.equal(
    (
      (await desktop.renderer(`window.ariadne.readNote('${noteId}')`)) as {
        status: string;
      }
    ).status,
    'ready',
  );
  await writeFile(
    join(evidence, 'result.json'),
    JSON.stringify(
      {
        projectId: project.container.itemId,
        collectionId: collection.container.itemId,
        itemId: noteId,
        result: 'passed',
      },
      null,
      2,
    ),
  );
  console.log(`Shared membership desktop smoke passed; evidence: ${evidence}`);
} finally {
  await desktop?.close();
}
