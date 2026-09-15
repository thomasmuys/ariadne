import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { DesktopInspector } from './desktop-inspector.ts';

export async function inspectInstalledWindow(options: {
  readonly executable: string;
  readonly profile: string;
  readonly cwd: string;
  readonly version: string;
  readonly evidence: string;
  readonly label: string;
}): Promise<Record<string, unknown>> {
  const { executable, profile, cwd, version, evidence, label } = options;
  const logs: string[] = [];
  let inspector: DesktopInspector | undefined;
  try {
    inspector = await DesktopInspector.launch(executable, null, profile, logs, {
      cwd,
    });
    const desktop = inspector;
    await desktop.evaluate(
      "globalThis.__smokeElectron = process.mainModule.require('electron'); undefined",
    );
    const deadline = Date.now() + 20_000;
    while (
      !(await desktop.evaluate(
        'globalThis.__smokeElectron.BrowserWindow.getAllWindows().some(window => !window.webContents.isLoading())',
      ))
    ) {
      assert.ok(
        Date.now() < deadline,
        'Installed window did not finish loading',
      );
      await delay(50);
    }
    await desktop.evaluate(
      'globalThis.__smokeWindow = globalThis.__smokeElectron.BrowserWindow.getAllWindows()[0]; undefined',
    );
    assert.equal(
      await desktop.renderer("document.querySelector('h1')?.textContent"),
      'Workspace',
    );
    assert.deepEqual(await desktop.renderer('window.ariadne.getShellInfo()'), {
      apiVersion: 1,
      platform: 'desktop',
    });
    const runtime = await desktop.evaluate(
      '({ version:globalThis.__smokeElectron.app.getVersion(), userData:globalThis.__smokeElectron.app.getPath("userData"), packaged:globalThis.__smokeElectron.app.isPackaged, executable:process.execPath, versions:process.versions, visible:globalThis.__smokeWindow.isVisible() })',
    );
    assert.ok(runtime && typeof runtime === 'object');
    const value = runtime as Record<string, unknown>;
    assert.equal(value.version, version);
    assert.equal(value.userData, profile);
    assert.equal(value.packaged, true);
    assert.equal(value.executable, executable);
    assert.equal(value.visible, true);
    const png = await desktop.evaluate(
      'globalThis.__smokeWindow.webContents.capturePage().then(image => image.toPNG().toString("base64"))',
    );
    assert.equal(typeof png, 'string');
    await writeFile(
      join(evidence, `${label}.png`),
      Buffer.from(String(png), 'base64'),
    );
    // Window close invokes the application's window-all-closed handler. An attached
    // Node inspector otherwise deliberately keeps a quitting process alive.
    const closeRequestedAt = Date.now();
    const exitDeadline = closeRequestedAt + 10_000;
    const closedMarker = 'ARIADNE_INSTALLED_WINDOW_CLOSED';
    await desktop.evaluate(
      `globalThis.__smokeWindow.once('closed', () => console.log('${closedMarker}')); setTimeout(() => globalThis.__smokeWindow.close(), 0); undefined`,
      Math.max(1, exitDeadline - Date.now()),
    );
    while (!logs.join('').includes(closedMarker) && Date.now() < exitDeadline)
      await delay(50);
    assert.ok(
      logs.join('').includes(closedMarker),
      'Installed window did not emit closed',
    );
    const closedObservedAt = Date.now();
    desktop.disconnect();
    while (
      desktop.process.exitCode === null &&
      desktop.process.signalCode === null &&
      Date.now() < exitDeadline
    )
      await delay(50);
    assert.equal(
      desktop.process.exitCode,
      0,
      'Closing installed window did not exit normally',
    );
    return {
      ...value,
      exitCode: desktop.process.exitCode,
      gracefulWindowClose: true,
      closeRequestedAt,
      closedObservedAt,
      exitedAt: Date.now(),
    };
  } finally {
    await inspector?.close();
    await writeFile(join(evidence, `${label}.log`), logs.join(''));
  }
}
