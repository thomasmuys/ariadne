import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { DesktopInspector } from './desktop-inspector.ts';
import { DesktopEvidence, finalizeDesktopPhase } from './desktop-evidence.ts';
import { desktopSmokePage, runSmokeScenario } from './smoke-scenario.ts';

/** Loading can finish before ready-to-show; observe the application's own show. */
export async function waitForInstalledWindow(
  desktop: Pick<DesktopInspector, 'evaluate' | 'process'>,
  deadline: number,
  observe: (state: Record<string, unknown>) => void,
): Promise<void> {
  assert.ok(Number.isFinite(deadline), 'Invalid installed startup deadline');
  const remaining = (): number => {
    assert.ok(
      desktop.process.exitCode === null && desktop.process.signalCode === null,
      'Installed process exited before its window became visible',
    );
    const duration = deadline - performance.now();
    assert.ok(
      duration > 0,
      'Installed window did not become visible and finish loading within the startup deadline',
    );
    return Math.min(20_000, duration);
  };
  for (;;) {
    const result = await desktop.evaluate(
      `(() => {
        globalThis.__smokeWindow ??= globalThis.__smokeElectron.BrowserWindow.getAllWindows()[0];
        const window = globalThis.__smokeWindow;
        if (!window) return {present:false};
        if (window.isDestroyed()) return {present:true,id:window.id,destroyed:true};
        return {present:true,id:window.id,destroyed:false,visible:window.isVisible(),loading:window.webContents.isLoading(),crashed:window.webContents.isCrashed()};
      })()`,
      remaining(),
    );
    assert.ok(result && typeof result === 'object');
    const state = result as Record<string, unknown>;
    observe(state);
    // A successful response arriving after the shared deadline is still late.
    remaining();
    assert.equal(typeof state.present, 'boolean');
    if (state.present) {
      assert.equal(typeof state.id, 'number');
      assert.equal(state.destroyed, false, 'Installed window was destroyed');
      assert.equal(state.crashed, false, 'Installed renderer crashed');
      assert.equal(typeof state.visible, 'boolean');
      assert.equal(typeof state.loading, 'boolean');
      if (state.visible && !state.loading) return;
    }
    await delay(Math.min(50, remaining()));
  }
}

export async function inspectInstalledWindow(options: {
  readonly executable: string;
  readonly profile: string;
  readonly cwd: string;
  readonly version: string;
  readonly evidence: string;
  readonly label: string;
  readonly smoke?: boolean;
}): Promise<Record<string, unknown>> {
  const { executable, profile, cwd, version, evidence, label } = options;
  const logs: string[] = [];
  const trace: Record<string, unknown>[] = [];
  const record = (stage: string, details: Record<string, unknown> = {}) => {
    trace.push({
      stage,
      time: Date.now(),
      monotonicMs: performance.now(),
      ...details,
    });
  };
  let inspector: DesktopInspector | undefined;
  let failure: { error: unknown } | undefined;
  const completed: string[] = [];
  const images = ['keyboard-focus', 'keyboard-guide', 'recovery', 'recovered'];
  const captures = new DesktopEvidence(options.smoke ? images : [], []);
  try {
    inspector = await DesktopInspector.launch(executable, null, profile, logs, {
      cwd,
    });
    const desktop = inspector;
    record('launched', { pid: desktop.process.pid });
    console.log(`Installed window ${label} PID ${String(desktop.process.pid)}`);
    desktop.process.on('exit', (code, signal) => {
      record('child-exit', { code, signal });
    });
    desktop.process.on('close', (code, signal) => {
      record('child-close', { code, signal });
    });
    // The existing window-startup allowance includes module readiness; it is
    // not restarted after inspector attachment observes the module appear.
    const deadline = performance.now() + 20_000;
    await desktop.initializeApplication(deadline);
    await waitForInstalledWindow(desktop, deadline, (state) => {
      record('startup-window', { deadline, ...state });
    });
    await desktop.evaluate(`
      globalThis.__traceInstalledClose = (event) => console.log('ARIADNE_INSTALLED_LIFECYCLE '+JSON.stringify({event,time:Date.now(),monotonicMs:performance.now(),windows:globalThis.__smokeElectron.BrowserWindow.getAllWindows().map(window=>({id:window.id,visible:window.isVisible(),destroyed:window.isDestroyed()})),resources:process.getActiveResourcesInfo()}));
      for (const event of ['window-all-closed','before-quit','will-quit','quit']) globalThis.__smokeElectron.app.prependListener(event,()=>globalThis.__traceInstalledClose(event));
      process.on('exit',()=>globalThis.__traceInstalledClose('process-exit'));
      globalThis.__smokeWindow.once('closed',()=>{ globalThis.__traceInstalledClose('window-closed'); console.log('ARIADNE_INSTALLED_WINDOW_CLOSED'); });
      globalThis.__traceInstalledClose('before-renderer-assertions'); undefined
    `);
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
    record('runtime-assertions-passed', value);
    if (options.smoke) {
      await runSmokeScenario(
        desktopSmokePage(desktop),
        async (name) => {
          await captures.capture(desktop, name, (png) =>
            writeFile(join(evidence, `${label}-${name}.png`), png),
          );
        },
        completed,
      );
      captures.assertComplete();
      record('smoke-passed', { completed });
    }
    const png = await desktop.evaluate(
      'globalThis.__smokeWindow.webContents.capturePage().then(image => image.toPNG().toString("base64"))',
    );
    assert.equal(typeof png, 'string');
    await writeFile(
      join(evidence, `${label}.png`),
      Buffer.from(String(png), 'base64'),
    );
    record('capture-written');
    await desktop.evaluate(
      "globalThis.__traceInstalledClose('before-close'); undefined",
    );
    // Window close invokes the application's window-all-closed handler. An attached
    // Node inspector otherwise deliberately keeps a quitting process alive.
    const closeRequestedAt = Date.now();
    const exitDeadline = performance.now() + 10_000;
    record('close-request');
    const closedMarker = 'ARIADNE_INSTALLED_WINDOW_CLOSED';
    await desktop.evaluate(
      'setTimeout(() => globalThis.__smokeWindow.close(), 0); undefined',
      Math.max(1, exitDeadline - performance.now()),
    );
    while (
      !logs.join('').includes(closedMarker) &&
      performance.now() < exitDeadline
    )
      await delay(50);
    assert.ok(
      logs.join('').includes(closedMarker),
      'Installed window did not emit closed',
    );
    const closedObservedAt = Date.now();
    record('closed-observed');
    desktop.disconnect();
    record('disconnect-request');
    while (
      desktop.process.exitCode === null &&
      desktop.process.signalCode === null &&
      performance.now() < exitDeadline
    )
      await delay(50);
    let pidExists: boolean | string = false;
    if (desktop.process.pid !== undefined) {
      try {
        process.kill(desktop.process.pid, 0);
        pidExists = true;
      } catch (error) {
        pidExists = String(error);
      }
    }
    record('close-deadline-observation', {
      exitCode: desktop.process.exitCode,
      signalCode: desktop.process.signalCode,
      pidExists,
    });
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
      completed,
    };
  } catch (error) {
    failure = { error };
    record('failed', {
      error: error instanceof Error ? error.stack : String(error),
    });
    if (inspector) {
      const diagnostic = new DesktopEvidence(['failure'], []);
      await diagnostic.capture(inspector, 'failure', (png) =>
        writeFile(join(evidence, `${label}-failure.png`), png),
      );
      record('failure-capture', { captures: diagnostic.captures });
    }
    throw error;
  } finally {
    await finalizeDesktopPhase(failure, async () => {
      record('cleanup-start');
      try {
        await inspector?.close();
        record('cleanup-end');
      } finally {
        record('smoke-evidence', { completed, captures: captures.captures });
        await writeFile(join(evidence, `${label}.log`), logs.join(''));
        await writeFile(
          join(evidence, `${label}-trace.json`),
          JSON.stringify(trace, null, 2) + '\n',
        );
      }
    });
  }
}
