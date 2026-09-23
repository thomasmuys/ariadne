import Database from 'better-sqlite3';
import { SqliteStore } from '../src/service/infrastructure/sqlite-store.ts';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, unlink, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { DesktopInspector } from './desktop-inspector.ts';

export async function runBackgroundSmoke(
  executable: string,
  entry: string | null,
  evidence: string,
): Promise<void> {
  const logs: string[] = [];
  const observations: Record<string, unknown> = { evidence };
  let desktop: DesktopInspector | undefined;
  try {
    // Rehearse the released format with the real production worker, including
    // the Forge executable. This profile is newly owned external evidence.
    const databaseDirectory = resolve(evidence, 'profile/database');
    await mkdir(databaseDirectory, { recursive: true });
    const priorPath = resolve(databaseDirectory, 'ariadne.sqlite');
    await writeFile(priorPath, '', { flag: 'wx' });
    const prior = new Database(priorPath);
    try {
      prior.exec(
        await readFile(
          resolve('fixtures/primary-sqlite/version-1.sql'),
          'utf8',
        ),
      );
    } finally {
      prior.close();
    }
    observations.priorPrimarySchemaVersion = 1;
    const inspector = await DesktopInspector.launch(
      executable,
      entry,
      resolve(evidence, 'profile'),
      logs,
    );
    desktop = inspector;
    await inspector.initializeApplication(performance.now() + 20_000);
    const deadline = Date.now() + 20_000;
    while (
      (await inspector.evaluate(
        `globalThis.__smokeElectron.BrowserWindow.getAllWindows().length`,
      )) !== 1
    ) {
      assert.ok(Date.now() < deadline);
      await delay(50);
    }
    await inspector.evaluate(
      `globalThis.__smokeWindow = globalThis.__smokeElectron.BrowserWindow.getAllWindows()[0]; globalThis.__service = process.mainModule.require(${entry ? JSON.stringify(entry) : "globalThis.__smokeElectron.app.getAppPath() + '/dist/desktop/main.cjs'"}).backgroundService; undefined`,
    );
    while (
      (await inspector.renderer(
        `Boolean(document.querySelector('a[href="#/items/editor-proof"]'))`,
      )) !== true
    ) {
      assert.ok(Date.now() < deadline);
      await delay(50);
    }
    await inspector.renderer(
      `document.querySelector('a[href="#/items/editor-proof"]').click(); undefined`,
    );
    while (
      (await inspector.renderer(
        `Boolean(document.querySelector('[contenteditable="true"]'))`,
      )) !== true
    ) {
      assert.ok(Date.now() < deadline);
      await delay(50);
    }
    observations.primaryStorage = await inspector.evaluate(
      `globalThis.__service.submit({kind:'storage-status'}).result`,
    );
    assert.deepEqual(observations.primaryStorage, {
      ok: true,
      value: { schemaVersion: 11, foreignKeys: true },
    });
    // The packaged worker imports synthetic bytes through its trusted main-owned
    // resources root. The renderer receives neither a source path nor object path.
    const resourceSource = resolve(evidence, 'synthetic-original.bin');
    const resourceBytes = Buffer.from(
      'synthetic managed original for worker smoke',
    );
    const resourceHash = createHash('sha256')
      .update(resourceBytes)
      .digest('hex');
    await writeFile(resourceSource, resourceBytes, { flag: 'wx' });
    const resourceCommand = {
      kind: 'import-managed',
      expectedRevision: 0,
      sourcePath: resourceSource,
      originalName: 'synthetic-original.bin',
      mediaType: 'application/octet-stream',
      idempotencyKey: 'packaged-worker-resource-1',
    };
    observations.resourceImport = await inspector.evaluate(
      `globalThis.__resourceCommand=${JSON.stringify(resourceCommand)}; globalThis.__service.submit({kind:'resource-import',command:globalThis.__resourceCommand}).result`,
    );
    const importResult = observations.resourceImport;
    assert.ok(
      importResult &&
        typeof importResult === 'object' &&
        'ok' in importResult &&
        importResult.ok === true &&
        'value' in importResult &&
        importResult.value &&
        typeof importResult.value === 'object' &&
        'status' in importResult.value &&
        importResult.value.status === 'imported' &&
        'resource' in importResult.value &&
        importResult.value.resource &&
        typeof importResult.value.resource === 'object' &&
        'id' in importResult.value.resource &&
        typeof importResult.value.resource.id === 'string',
    );
    const resourceId = importResult.value.resource.id;
    assert.deepEqual(
      await readFile(
        resolve(
          evidence,
          'profile/resources/objects',
          resourceHash.slice(0, 2),
          resourceHash,
        ),
      ),
      resourceBytes,
    );
    await unlink(resourceSource);
    // The real worker owns the existing disposable SQLite feasibility operation.
    const native = await inspector.evaluate(
      `globalThis.__service.submit({kind:'native-probe',options:{phase:'create',directory:${JSON.stringify(resolve(evidence, 'native'))},migrationsDirectory:${JSON.stringify(resolve('fixtures/native-sqlite'))}}}).result`,
    );
    observations.native = native;
    assert.ok(
      native &&
        typeof native === 'object' &&
        'ok' in native &&
        native.ok === true,
    );
    await inspector.evaluate(
      `globalThis.__busy = globalThis.__service.submit({kind:'checksum',text:'synthetic background workload',rounds:10000000}); globalThis.__done = false; globalThis.__busy.result.then(value => {globalThis.__done = true; globalThis.__result = value;}); undefined`,
    );
    await inspector.evaluate(`globalThis.__smokeWindow.focus(); undefined`);
    await inspector.renderer(
      `new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`,
    );
    await inspector.renderer(
      `document.querySelector('[contenteditable="true"]').focus(); undefined`,
    );
    assert.equal(
      await inspector.renderer(
        `document.activeElement?.getAttribute('contenteditable')`,
      ),
      'true',
    );
    observations.beforeTyping = await inspector.renderer(
      `({active:document.activeElement?.outerHTML,selection:String(window.getSelection()),text:document.querySelector('[contenteditable="true"]').textContent})`,
    );
    const latencies: number[] = [];
    for (const keyCode of ['W', 'o', 'r', 'k', 'e', 'r']) {
      assert.equal(await inspector.evaluate('globalThis.__done'), false);
      const start = performance.now();
      await inspector.evaluate(
        `globalThis.__smokeWindow.focus(); for (const type of ['keyDown','char','keyUp']) globalThis.__smokeWindow.webContents.sendInputEvent({type,keyCode:${JSON.stringify(keyCode)}}); undefined`,
      );
      while (
        (await inspector.renderer(
          `document.querySelector('[contenteditable="true"]').textContent.includes(${JSON.stringify('Worker'.slice(0, latencies.length + 1))})`,
        )) !== true
      ) {
        observations.lastTypingState = await inspector.renderer(
          `({active:document.activeElement?.outerHTML,text:document.querySelector('[contenteditable="true"]').textContent})`,
        );
        assert.ok(
          performance.now() - start < 1_000,
          'Typed character was not rendered within one second',
        );
        await delay(10);
      }
      latencies.push(performance.now() - start);
    }
    observations.typingRoundTripMs = latencies;
    assert.ok(
      Math.max(...latencies) < 1_000,
      'Typing must remain responsive while the actual worker is busy',
    );
    await inspector.evaluate('globalThis.__busy.cancel(); undefined');
    observations.cancelled = await inspector.evaluate(
      'globalThis.__busy.result',
    );
    assert.deepEqual(observations.cancelled, {
      ok: false,
      error: { code: 'cancelled', message: 'The operation was cancelled.' },
    });
    // Inspector supplies the native dialog choice; the production unload guard runs.
    await inspector.evaluate(
      `globalThis.__dialogs=[]; globalThis.__smokeElectron.dialog.showMessageBoxSync = (_window, options) => { globalThis.__dialogs.push(options); return 0; }; globalThis.__smokeWindow.close(); undefined`,
    );
    await delay(200);
    assert.equal(
      await inspector.evaluate('globalThis.__smokeWindow.isDestroyed()'),
      false,
    );
    assert.equal(await inspector.evaluate('globalThis.__dialogs.length'), 1);
    observations.unsavedGuard = 'Keep editing retained the editor and service';
    await inspector.evaluate(
      `globalThis.__lost = globalThis.__service.submit({kind:'checksum',text:'crash test',rounds:10000000}); globalThis.__service.worker.terminate(); undefined`,
    );
    observations.workerLoss = await inspector.evaluate(
      'globalThis.__lost.result',
    );
    assert.ok(
      JSON.stringify(observations.workerLoss).includes('worker-failed'),
    );
    observations.recoveredPrimaryStorage = await inspector.evaluate(
      `globalThis.__service.submit({kind:'storage-status'}).result`,
    );
    assert.deepEqual(
      observations.recoveredPrimaryStorage,
      observations.primaryStorage,
    );
    observations.resourceReplay = await inspector.evaluate(
      `globalThis.__service.submit({kind:'resource-import',command:globalThis.__resourceCommand}).result`,
    );
    assert.deepEqual(observations.resourceReplay, {
      ok: true,
      value: { ...importResult.value, status: 'replayed' },
    });
    observations.resourceResolution = await inspector.evaluate(
      `globalThis.__service.submit({kind:'resource-resolve',resourceId:${JSON.stringify(resourceId)}}).result`,
    );
    assert.deepEqual(observations.resourceResolution, {
      ok: true,
      value: { status: 'ready', resource: importResult.value.resource },
    });
    observations.recovered = await inspector.evaluate(
      `globalThis.__service.submit({kind:'checksum',text:'recovered',rounds:1}).result`,
    );
    assert.ok(JSON.stringify(observations.recovered).includes('"ok":true'));
    assert.equal(
      await inspector.renderer(
        `document.querySelector('[contenteditable="true"]').textContent.includes('Worker')`,
      ),
      true,
    );
    await inspector.evaluate(
      `globalThis.__smokeElectron.dialog.showMessageBoxSync = () => 1; globalThis.__smokeWindow.close(); undefined`,
    );
    inspector.disconnect();
    const exitDeadline = Date.now() + 10_000;
    while (inspector.process.exitCode === null) {
      assert.ok(Date.now() < exitDeadline);
      await delay(50);
    }
    assert.equal(inspector.process.exitCode, 0);
    observations.normalExit = 0;
    // Relaunch the same synthetic profile through the actual application entry.
    // The source is gone; the accepted resource still opens by its stable ID.
    const reopened = await DesktopInspector.launch(
      executable,
      entry,
      resolve(evidence, 'profile'),
      logs,
    );
    desktop = reopened;
    await reopened.initializeApplication(performance.now() + 20_000);
    await reopened.evaluate(
      `globalThis.__service = process.mainModule.require(${entry ? JSON.stringify(entry) : "globalThis.__smokeElectron.app.getAppPath() + '/dist/desktop/main.cjs'"}).backgroundService; undefined`,
    );
    observations.resourceAfterRelaunch = await reopened.evaluate(
      `globalThis.__service.submit({kind:'resource-resolve',resourceId:${JSON.stringify(resourceId)}}).result`,
    );
    assert.deepEqual(observations.resourceAfterRelaunch, {
      ok: true,
      value: { status: 'ready', resource: importResult.value.resource },
    });
    await reopened.evaluate(`globalThis.__smokeElectron.app.quit(); undefined`);
    reopened.disconnect();
    const relaunchExitDeadline = Date.now() + 10_000;
    while (reopened.process.exitCode === null) {
      assert.ok(Date.now() < relaunchExitDeadline);
      await delay(50);
    }
    assert.equal(reopened.process.exitCode, 0);
    desktop = undefined;
    // Inspect the exact production file after its owning process exits. This
    // uses the primary-store adapter, not the disposable native-probe schema.
    const primaryPath = resolve(evidence, 'profile/database/ariadne.sqlite');
    const primaryBefore = await readFile(primaryPath);
    const primary = new SqliteStore(primaryPath);
    try {
      observations.reopenedPrimaryStorage = primary.status();
      assert.deepEqual(
        primary.read((session) => session.all('SELECT * FROM ariadne_schema')),
        [{ singleton: 1, version: 11 }],
      );
    } finally {
      primary.close();
    }
    assert.deepEqual(await readFile(primaryPath), primaryBefore);
    const backupDirectories = (await readdir(databaseDirectory)).filter(
      (name) => name.startsWith('pre-upgrade-v1-'),
    );
    assert.equal(backupDirectories.length, 1);
    const backupDirectory = backupDirectories[0];
    assert.ok(backupDirectory);
    const backupPath = resolve(
      databaseDirectory,
      backupDirectory,
      'ariadne.sqlite',
    );
    const backup = new Database(backupPath, {
      readonly: true,
      fileMustExist: true,
    });
    try {
      assert.equal(backup.pragma('user_version', { simple: true }), 1);
      assert.equal(backup.pragma('integrity_check', { simple: true }), 'ok');
      assert.deepEqual(backup.prepare('SELECT * FROM retained_content').all(), [
        { id: 'stable-one', body: 'retained prior-format content' },
      ]);
      observations.preUpgradeBackup = {
        schemaVersion: 1,
        retainedContent: true,
        integrity: 'ok',
      };
    } finally {
      backup.close();
    }
    const upgraded = new Database(primaryPath, {
      readonly: true,
      fileMustExist: true,
    });
    try {
      assert.deepEqual(
        upgraded.prepare('SELECT * FROM retained_content').all(),
        [{ id: 'stable-one', body: 'retained prior-format content' }],
      );
      observations.upgradePreservedContent = true;
    } finally {
      upgraded.close();
    }
    observations.passed = true;
  } catch (error) {
    observations.failure = String(error);
    throw error;
  } finally {
    await desktop?.close();
    const artifacts: Record<string, string> = {};
    for (const path of [
      'dist/desktop/main.cjs',
      'dist/service/worker.cjs',
      'dist/preload/index.cjs',
    ])
      artifacts[path] = createHash('sha256')
        .update(await readFile(path))
        .digest('hex');
    await writeFile(
      resolve(evidence, 'results.json'),
      JSON.stringify({ ...observations, artifacts }, null, 2),
    );
    await writeFile(resolve(evidence, 'desktop.log'), logs.join(''));
    console.log(`Background service evidence: ${evidence}`);
  }
}
