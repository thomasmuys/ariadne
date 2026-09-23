import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { DesktopInspector } from './desktop-inspector.ts';
import { desktopSmokePage, smokeWait } from './smoke-scenario.ts';
import { waitForInstalledWindow } from './windows-installed-window.ts';

async function launch(
  executable: string,
  profile: string,
  cwd: string,
  logs: string[],
) {
  const desktop = await DesktopInspector.launch(
    executable,
    null,
    profile,
    logs,
    { cwd },
  );
  const deadline = performance.now() + 20_000;
  await desktop.initializeApplication(deadline);
  await waitForInstalledWindow(desktop, deadline, () => {});
  return desktop;
}
async function capture(desktop: DesktopInspector, path: string) {
  await desktop.renderer(
    'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))',
  );
  await delay(100);
  const image = await desktop.evaluate(
    'globalThis.__smokeWindow.webContents.capturePage().then(image => image.toPNG().toString("base64"))',
  );
  if (typeof image !== 'string') throw new Error('Invalid note screenshot');
  await writeFile(path, Buffer.from(image, 'base64'));
}
async function key(
  desktop: DesktopInspector,
  keyCode: string,
  modifiers: string[] = [],
) {
  const event = { keyCode, modifiers };
  await desktop.evaluate(`globalThis.__smokeWindow.focus();
    globalThis.__smokeWindow.webContents.sendInputEvent(${JSON.stringify({ ...event, type: 'keyDown' })});
    ${keyCode === 'Return' ? `globalThis.__smokeWindow.webContents.sendInputEvent(${JSON.stringify({ ...event, type: 'char' })});` : ''}
    globalThis.__smokeWindow.webContents.sendInputEvent(${JSON.stringify({ ...event, type: 'keyUp' })}); undefined`);
  await delay(35);
}
async function type(desktop: DesktopInspector, value: string) {
  for (const character of value) {
    await desktop.evaluate(
      `globalThis.__smokeWindow.webContents.sendInputEvent(${JSON.stringify({ type: 'char', keyCode: character })}); undefined`,
    );
  }
}
async function tabTo(desktop: DesktopInspector, selector: string) {
  for (let step = 0; step < 25; step++) {
    if (
      (await desktop.renderer(
        `document.activeElement?.matches(${JSON.stringify(selector)})`,
      )) === true
    )
      return;
    await key(desktop, 'Tab');
  }
  assert.fail(`Keyboard focus did not reach ${selector}`);
}
async function stop(desktop: DesktopInspector) {
  await desktop.evaluate(
    'setTimeout(() => globalThis.__smokeWindow.close(), 0); undefined',
  );
  desktop.disconnect();
  const deadline = Date.now() + 10_000;
  while (desktop.process.exitCode === null && Date.now() < deadline)
    await delay(50);
  assert.equal(
    desktop.process.exitCode,
    0,
    'Packaged note process did not close normally',
  );
}

export async function runNotePreviewSmoke(options: {
  readonly executable: string;
  readonly profile: string;
  readonly cwd: string;
  readonly evidence: string;
}) {
  const logs: string[] = [];
  let desktop: DesktopInspector | undefined;
  let itemId: string;
  try {
    desktop = await launch(
      options.executable,
      options.profile,
      options.cwd,
      logs,
    );
    const page = desktopSmokePage(desktop);
    await smokeWait(
      page,
      "document.querySelector('h1')?.textContent",
      'Workspace',
    );
    await tabTo(
      desktop,
      'main section[aria-labelledby="notes-heading"] > button',
    );
    assert.equal(
      await desktop.renderer('document.activeElement?.textContent?.trim()'),
      'New note',
    );
    await key(desktop, 'Return');
    await smokeWait(page, "document.querySelector('h1')?.textContent", 'Note');
    const hash = await desktop.renderer('location.hash');
    assert.equal(typeof hash, 'string');
    itemId = decodeURIComponent(String(hash).slice('#/items/'.length));
    assert.match(
      itemId,
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    await tabTo(desktop, '#note-title');
    await key(desktop, 'A', ['control']);
    await type(desktop, 'Packaged field note');
    await tabTo(desktop, '[role="textbox"][aria-label="Note editor"]');
    await type(desktop, 'Durable body');
    await key(desktop, 'S', ['control']);
    await smokeWait(
      page,
      "document.querySelector('p[role=\"status\"]')?.textContent?.includes('Saved · revision 2')",
      true,
    );
    await capture(desktop, join(options.evidence, 'note-saved.png'));
    await stop(desktop);
    desktop = undefined;

    const database = new Database(
      join(options.profile, 'database', 'ariadne.sqlite'),
      { readonly: true, fileMustExist: true },
    );
    const persisted = database
      .prepare(
        `SELECT c.id, c.title, c.payload_json, h.current_revision,
       (SELECT count(*) FROM note_revisions WHERE item_id = c.id) AS revisions
       FROM content_items c JOIN note_heads h ON h.item_id = c.id WHERE c.id = ?`,
      )
      .get(itemId);
    database.close();
    assert.ok(persisted && typeof persisted === 'object');
    assert.equal((persisted as { title: string }).title, 'Packaged field note');
    assert.equal(
      (persisted as { current_revision: number }).current_revision,
      2,
    );
    assert.equal((persisted as { revisions: number }).revisions, 2);
    assert.match(
      (persisted as { payload_json: string }).payload_json,
      /Durable body/,
    );

    desktop = await launch(
      options.executable,
      options.profile,
      options.cwd,
      logs,
    );
    const reopened = desktopSmokePage(desktop);
    await smokeWait(
      reopened,
      "document.querySelector('h1')?.textContent",
      'Workspace',
    );
    await tabTo(desktop, `a[href="#/items/${itemId}"]`);
    await key(desktop, 'Return');
    await smokeWait(
      reopened,
      "document.querySelector('#note-title')?.value",
      'Packaged field note',
    );
    await smokeWait(
      reopened,
      "document.querySelector('[aria-label=\"Note editor\"]')?.textContent?.includes('Durable body')",
      true,
    );
    assert.equal(await desktop.renderer('location.hash'), `#/items/${itemId}`);
    await tabTo(desktop, '#note-title');
    await key(desktop, 'A', ['control']);
    await type(desktop, 'My unsaved draft');
    const external = await desktop.renderer(
      `window.ariadne.executeNote({kind:'save',itemId:${JSON.stringify(itemId)},expectedRevision:2,idempotencyKey:'packaged-external-save',title:'Other accepted revision',editor:{formatVersion:1,document:{type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'External'}]}]}}})`,
    );
    assert.ok(external && typeof external === 'object' && 'status' in external);
    assert.equal((external as { status: string }).status, 'saved');
    await smokeWait(
      reopened,
      'document.querySelector(\'[aria-label="Newer note revision"]\') !== null',
      true,
    );
    await key(desktop, 'S', ['control']);
    await smokeWait(
      reopened,
      "document.querySelector('p[role=\"status\"]')?.textContent?.includes('newer revision')",
      true,
    );
    assert.equal(
      await desktop.renderer("document.querySelector('#note-title')?.value"),
      'My unsaved draft',
    );
    const conflictFocus = await desktop.renderer('document.activeElement?.id');
    assert.equal(
      conflictFocus,
      'note-title',
      'Stale save moved keyboard focus away from the draft',
    );
    await capture(desktop, join(options.evidence, 'note-stale-draft.png'));
    // The stale draft deliberately remains unsaved. Keep the closing process
    // deterministic by exercising the explicit discard branch of the native dialog.
    await desktop.evaluate(
      `globalThis.__smokeElectron.dialog.showMessageBoxSync = () => 1; undefined`,
    );
    await stop(desktop);
    desktop = undefined;
    desktop = await launch(
      options.executable,
      options.profile,
      options.cwd,
      logs,
    );
    const clearing = desktopSmokePage(desktop);
    await smokeWait(
      clearing,
      "document.querySelector('h1')?.textContent",
      'Workspace',
    );
    await tabTo(
      desktop,
      'main section[aria-labelledby="notes-heading"] > button',
    );
    await key(desktop, 'Return');
    await smokeWait(
      clearing,
      "document.querySelector('h1')?.textContent",
      'Note',
    );
    const clearedHash = await desktop.renderer('location.hash');
    assert.equal(typeof clearedHash, 'string');
    const clearedItemId = decodeURIComponent(
      String(clearedHash).slice('#/items/'.length),
    );
    await tabTo(desktop, '[role="textbox"][aria-label="Note editor"]');
    await type(desktop, 'Clear this body');
    await key(desktop, 'S', ['control']);
    await smokeWait(
      clearing,
      "document.querySelector('p[role=\"status\"]')?.textContent?.includes('Saved · revision 2')",
      true,
    );
    await key(desktop, 'A', ['control']);
    await key(desktop, 'Backspace');
    await smokeWait(
      clearing,
      'document.querySelector(\'[aria-label="Note editor"]\')?.textContent',
      '',
    );
    await key(desktop, 'S', ['control']);
    await smokeWait(
      clearing,
      "document.querySelector('p[role=\"status\"]')?.textContent?.includes('Saved · revision 3')",
      true,
    );
    await stop(desktop);
    desktop = undefined;
    const clearedDatabase = new Database(
      join(options.profile, 'database', 'ariadne.sqlite'),
      { readonly: true, fileMustExist: true },
    );
    const cleared = clearedDatabase
      .prepare(
        `SELECT c.payload_json, h.current_revision,
       (SELECT count(*) FROM note_revisions WHERE item_id = c.id) AS revisions
       FROM content_items c JOIN note_heads h ON h.item_id = c.id WHERE c.id = ?`,
      )
      .get(clearedItemId);
    clearedDatabase.close();
    assert.ok(cleared && typeof cleared === 'object');
    assert.equal((cleared as { current_revision: number }).current_revision, 3);
    assert.equal((cleared as { revisions: number }).revisions, 3);
    assert.deepEqual(
      JSON.parse((cleared as { payload_json: string }).payload_json),
      {
        editor: {
          formatVersion: 1,
          document: {
            type: 'doc',
            content: [{ type: 'paragraph', content: [] }],
          },
        },
      },
    );
    desktop = await launch(
      options.executable,
      options.profile,
      options.cwd,
      logs,
    );
    const clearedReopened = desktopSmokePage(desktop);
    await smokeWait(
      clearedReopened,
      "document.querySelector('h1')?.textContent",
      'Workspace',
    );
    await tabTo(desktop, `a[href="#/items/${clearedItemId}"]`);
    await key(desktop, 'Return');
    await smokeWait(
      clearedReopened,
      "document.querySelector('p[role=\"status\"]')?.textContent?.includes('Saved · revision 3')",
      true,
    );
    assert.equal(
      await desktop.renderer(
        'document.querySelector(\'[aria-label="Note editor"]\')?.textContent',
      ),
      '',
    );
    await capture(desktop, join(options.evidence, 'note-cleared-reopened.png'));
    await stop(desktop);
    desktop = undefined;
    await writeFile(
      join(options.evidence, 'note-result.json'),
      JSON.stringify(
        {
          itemId,
          persisted,
          reopened: true,
          staleDraftRetained: true,
          conflictFocus,
          clearedItemId,
          cleared,
          clearedReopened: true,
        },
        null,
        2,
      ) + '\n',
    );
    return {
      itemId,
      persisted,
      reopened: true,
      staleDraftRetained: true,
      conflictFocus,
      clearedItemId,
      cleared,
      clearedReopened: true,
    };
  } finally {
    await desktop?.close();
    await writeFile(join(options.evidence, 'note-process.log'), logs.join(''));
  }
}
