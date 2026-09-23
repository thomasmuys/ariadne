import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { arch, cpus, release, tmpdir, totalmem } from 'node:os';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { inspect } from 'node:util';
import { DesktopInspector } from './desktop-inspector.ts';
import { DesktopEvidence, finalizeDesktopPhase } from './desktop-evidence.ts';
import { waitForRecoveredFrames } from './desktop-readiness.ts';
import { exerciseRenderer } from './renderer-acceptance.ts';

// Profiles must remain outside source/install trees, including future data paths.
const evidence = await mkdtemp(resolve(tmpdir(), 'AriadneDesktopSmoke-'));
const results: Record<string, unknown>[] = [];
const artifacts: Record<string, string> = {};
const completion = new DesktopEvidence(
  [
    'workspace.png',
    'workspace-keyboard-focus.png',
    'help-menu.png',
    'keyboard-guide.png',
    'about-dialog.png',
    'workspace-480.png',
    'navigation-480.png',
    'guide-480.png',
    'workspace-320.png',
    'navigation-320.png',
    'guide-320.png',
    'navigation-breakpoint-dismissed.png',
    'navigation-breakpoint-next-tab.png',
    'workspace-200-percent.png',
    'guide-200-percent.png',
    'guide-200-percent-scrolled.png',
    'unavailable.png',
    'recovery.png',
    'recovered.png',
    'crash-recovered.png',
    'crash-recovered-keyboard.png',
  ],
  ['launch-1', 'launch-2', 'launch-3'],
);

function assertDenied(attempt: unknown): void {
  assert.ok(
    attempt &&
      typeof attempt === 'object' &&
      'denied' in attempt &&
      attempt.denied === true,
  );
}

async function eventually(
  check: () => Promise<unknown>,
  expected: unknown,
  deadline = Date.now() + 15_000,
): Promise<void> {
  let actual: unknown;
  do {
    actual = await check();
    if (JSON.stringify(actual) === JSON.stringify(expected)) return;
    await delay(50);
  } while (Date.now() < deadline);
  assert.deepEqual(actual, expected);
}

async function screenshot(
  inspector: DesktopInspector,
  name: string,
  expectedHeading: string,
  recovery?: { pid: number; deadline: number },
): Promise<void> {
  assert.equal(
    await inspector.renderer(`document.querySelector('h1')?.textContent`),
    expectedHeading,
  );
  await completion.capture(
    inspector,
    name,
    (png) => writeFile(resolve(evidence, name), png),
    recovery
      ? (trace) =>
          waitForRecoveredFrames(
            inspector,
            recovery.pid,
            recovery.deadline,
            trace,
          )
      : undefined,
  );
  assert.equal(
    await inspector.renderer(`document.querySelector('h1')?.textContent`),
    expectedHeading,
  );
  if (recovery) {
    assert.equal(
      await inspector.evaluate(
        'globalThis.__smokeWindow.webContents.getOSProcessId()',
      ),
      recovery.pid,
    );
    assert.deepEqual(
      await inspector.renderer('window.ariadne.getShellInfo()'),
      { apiVersion: 1, platform: 'desktop' },
    );
  }
}

async function exercise(
  inspector: DesktopInspector,
  evidenceDetails: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  await inspector.evaluate(
    `globalThis.__smokeLifecycle = []; globalThis.__smokeWindow.webContents.on('did-fail-load', (_event,errorCode,errorDescription,url,isMainFrame,processId,routingId) => globalThis.__smokeLifecycle.push({event:'did-fail-load',at:Date.now(),errorCode,errorDescription,url,isMainFrame,processId,routingId})); globalThis.__smokeWindow.webContents.on('render-process-gone', (_event,details) => globalThis.__smokeLifecycle.push({event:'render-process-gone',at:Date.now(),...details})); globalThis.__smokeWindow.webContents.on('did-finish-load', () => globalThis.__smokeLifecycle.push({event:'did-finish-load',at:Date.now(),pid:globalThis.__smokeWindow.webContents.getOSProcessId(),url:globalThis.__smokeWindow.webContents.getURL()})); undefined`,
  );
  await inspector.evaluate(
    `for (const event of ['focus','blur','show','hide','minimize','restore']) globalThis.__smokeWindow.on(event, () => globalThis.__smokeLifecycle.push({event,at:Date.now(),visible:globalThis.__smokeWindow.isVisible(),focused:globalThis.__smokeWindow.isFocused(),minimized:globalThis.__smokeWindow.isMinimized()})); undefined`,
  );
  const bridge = await inspector.renderer(`(async () => ({
    info: await window.ariadne.getShellInfo(),
    keys: Object.keys(window.ariadne),
    extraRejected: await window.ariadne.getShellInfo('unexpected').then(() => false, () => true),
    globals: ['require','process','Buffer','ipcRenderer','electron'].map(key => typeof window[key])
  }))()`);
  evidenceDetails.bridge = bridge;
  assert.deepEqual(bridge, {
    info: { apiVersion: 1, platform: 'desktop' },
    keys: [
      'getShellInfo',
      'getAppearance',
      'setAppearance',
      'executeNote',
      'readNote',
      'listNotes',
      'noteChanges',
      'onNoteChange',
      'executeContainer',
      'listContainers',
      'readContainer',
      'executeMembership',
      'listMembers',
      'readMembership',
      'onWorkspaceChange',
    ],
    extraRejected: true,
    globals: ['undefined', 'undefined', 'undefined', 'undefined', 'undefined'],
  });
  const invalidAppearance = await inspector.renderer(
    `window.ariadne.setAppearance({version:1,density:'private-density',textSize:'standard'})`,
  );
  evidenceDetails.invalidAppearance = invalidAppearance;
  assert.deepEqual(invalidAppearance, {
    status: 'invalid',
    reason: 'Invalid appearance request',
    fieldErrors: [
      {
        code: 'format',
        path: 'density',
        message: 'This field has an invalid format.',
      },
    ],
  });
  assert.deepEqual(await inspector.renderer('window.ariadne.getAppearance()'), {
    version: 1,
    density: 'comfortable',
    textSize: 'standard',
  });
  await screenshot(inspector, 'workspace.png', 'Workspace');
  const rendererEvidence: Record<string, unknown> = {};
  evidenceDetails.renderer = rendererEvidence;
  await exerciseRenderer(
    inspector,
    (name, heading) => screenshot(inspector, name, heading),
    rendererEvidence,
  );
  await inspector.renderer(
    `document.querySelector('a[href="#/items/sample-02"]')?.focus(); undefined`,
  );
  // Use the real renderer input path, rather than dispatching a synthetic DOM click.
  await inspector.evaluate(
    `globalThis.__smokeWindow.focus(); globalThis.__smokeWindow.webContents.sendInputEvent({type:'keyDown',keyCode:'Return'}); globalThis.__smokeWindow.webContents.sendInputEvent({type:'char',keyCode:'Return'}); globalThis.__smokeWindow.webContents.sendInputEvent({type:'keyUp',keyCode:'Return'}); undefined`,
  );
  await eventually(
    () => inspector.renderer(`document.querySelector('h1')?.textContent`),
    'This page could not be loaded',
  );
  await screenshot(inspector, 'recovery.png', 'This page could not be loaded');
  await inspector.evaluate(
    `globalThis.__smokeWindow.webContents.sendInputEvent({type:'keyDown',keyCode:'Tab'}); globalThis.__smokeWindow.webContents.sendInputEvent({type:'keyUp',keyCode:'Tab'}); undefined`,
  );
  assert.equal(
    await inspector.renderer('document.activeElement?.textContent'),
    'Retry',
  );
  await inspector.evaluate(
    `globalThis.__smokeWindow.webContents.sendInputEvent({type:'keyDown',keyCode:'Return'}); globalThis.__smokeWindow.webContents.sendInputEvent({type:'char',keyCode:'Return'}); globalThis.__smokeWindow.webContents.sendInputEvent({type:'keyUp',keyCode:'Return'}); undefined`,
  );
  await eventually(
    () => inspector.renderer(`document.querySelector('h1')?.textContent`),
    'Back on track',
  );
  await screenshot(inspector, 'recovered.png', 'Back on track');
  evidenceDetails.keyboardRecovery =
    'Enter opens example; Tab focuses Retry; Enter restores sample';

  const restrictions = await inspector.renderer(`(async () => {
    const violations = [];
    document.addEventListener('securitypolicyviolation', event => violations.push(event.violatedDirective));
    const inline = document.createElement('script'); inline.textContent = 'window.__inlineExecuted = true'; document.body.append(inline);
    const remote = document.createElement('script'); remote.src = 'https://example.invalid/smoke.js'; document.body.append(remote);
    const frame = document.createElement('iframe'); frame.src = 'ariadne://app/index.html'; document.body.append(frame);
    const networkDenied = await fetch('https://example.invalid/smoke').then(() => false, () => true);
    const fileDenied = await fetch('file:///C:/Windows/win.ini').then(() => false, () => true);
    const permission = await Notification.requestPermission();
    const popup = window.open('https://example.invalid/popup');
    await new Promise(resolve => setTimeout(resolve, 250));
    return { inlineExecuted: window.__inlineExecuted === true, violations, networkDenied, fileDenied, permission, popupDenied: popup === null };
  })()`);
  evidenceDetails.restrictions = restrictions;
  assert.ok(restrictions && typeof restrictions === 'object');
  assert.equal(
    'inlineExecuted' in restrictions && restrictions.inlineExecuted,
    false,
  );
  assert.equal(
    'networkDenied' in restrictions && restrictions.networkDenied,
    true,
  );
  assert.equal('fileDenied' in restrictions && restrictions.fileDenied, true);
  assert.equal(
    'permission' in restrictions && restrictions.permission,
    'denied',
  );
  assert.equal('popupDenied' in restrictions && restrictions.popupDenied, true);
  assert.ok(
    'violations' in restrictions && Array.isArray(restrictions.violations),
  );
  for (const directive of ['script-src-elem', 'frame-src', 'connect-src'])
    assert.ok(restrictions.violations.includes(directive));
  assert.equal(
    await inspector.evaluate(
      'globalThis.__smokeElectron.BrowserWindow.getAllWindows().length',
    ),
    1,
  );

  await inspector.evaluate(
    `globalThis.__smokeNavigation = []; for (const name of ['will-navigate', 'will-frame-navigate']) globalThis.__smokeWindow.webContents.on(name, (event, url) => globalThis.__smokeNavigation.push({event:name,url:event.url ?? url,denied:event.defaultPrevented})); undefined`,
  );
  for (const target of [
    'https://example.invalid/navigation',
    'file:///C:/Windows/win.ini',
    'ariadne://app/index.html?unexpected=1',
  ]) {
    await inspector.renderer(
      `location.href = ${JSON.stringify(target)}; undefined`,
    );
    await delay(150);
    assert.equal(
      await inspector.evaluate('globalThis.__smokeWindow.webContents.getURL()'),
      'ariadne://app/index.html#/items/sample-02',
    );
  }
  const navigation = await inspector.evaluate('globalThis.__smokeNavigation');
  evidenceDetails.navigation = navigation;
  assert.ok(Array.isArray(navigation) && navigation.length > 0);
  for (const attempt of navigation) assertDenied(attempt);

  const downloadDirectory = resolve(evidence, 'downloads');
  await mkdir(downloadDirectory);
  await inspector.evaluate(
    `globalThis.__smokeDownloads = []; globalThis.__smokeRequestErrors = []; globalThis.__smokeDownloadNavigationStart = globalThis.__smokeNavigation.length; globalThis.__smokeWindow.webContents.session.setDownloadPath(${JSON.stringify(downloadDirectory)}); globalThis.__smokeWindow.webContents.session.webRequest.onErrorOccurred(details => globalThis.__smokeRequestErrors.push({url:details.url,error:details.error})); globalThis.__smokeWindow.webContents.session.on('will-download', (event, item) => globalThis.__smokeDownloads.push({url:item.getURL(),denied:event.defaultPrevented})); undefined`,
  );
  await inspector.renderer(
    `(() => { const link = document.createElement('a'); link.href='ariadne://app/index.html'; link.download='smoke.html'; document.body.append(link); link.click(); link.remove(); })()`,
  );
  await delay(500);
  const downloads = await inspector.evaluate('globalThis.__smokeDownloads');
  const downloadRequestErrors = await inspector.evaluate(
    `globalThis.__smokeRequestErrors.filter(attempt => attempt.url === 'ariadne://app/index.html' && ['net::ERR_BLOCKED_BY_CLIENT','net::ERR_ACCESS_DENIED','net::ERR_BLOCKED_BY_RESPONSE'].includes(attempt.error))`,
  );
  const downloadNavigation = await inspector.evaluate(
    'globalThis.__smokeNavigation.slice(globalThis.__smokeDownloadNavigationStart)',
  );
  evidenceDetails.downloads = {
    downloads,
    downloadRequestErrors,
    downloadNavigation,
  };
  assert.ok(Array.isArray(downloads));
  assert.ok(Array.isArray(downloadNavigation));
  assert.ok(Array.isArray(downloadRequestErrors));
  assert.ok(
    downloads.length > 0 ||
      downloadNavigation.length > 0 ||
      downloadRequestErrors.length > 0,
    'Download must have an observed denial, not merely an absent file',
  );
  for (const attempt of downloads) assertDenied(attempt);
  for (const attempt of downloadNavigation) assertDenied(attempt);
  assert.deepEqual(await readdir(downloadDirectory), []);

  // Only the dialog choice is automated through the inspector. The production
  // renderer-gone handler, retry load, preload and React boot all execute normally.
  evidenceDetails.beforeCrash = await inspector.evaluate(
    `(async () => ({at:Date.now(),pid:globalThis.__smokeWindow.webContents.getOSProcessId(),visible:globalThis.__smokeWindow.isVisible(),focused:globalThis.__smokeWindow.isFocused(),minimized:globalThis.__smokeWindow.isMinimized(),renderer:await globalThis.__smokeWindow.webContents.executeJavaScript('({visibility:document.visibilityState,heading:document.querySelector("h1")?.textContent})')}))()`,
  );
  await inspector.evaluate(
    `globalThis.__smokeDialogs = []; globalThis.__smokeCrashAt = Date.now(); globalThis.__smokeBeforeCrashPid = globalThis.__smokeWindow.webContents.getOSProcessId(); globalThis.__smokeElectron.dialog.showMessageBox = async (...args) => { globalThis.__smokeDialogs.push({at:Date.now(),options:args.at(-1)}); return {response:0,checkboxChecked:false}; }; globalThis.__smokeWindow.webContents.forcefullyCrashRenderer(); undefined`,
  );
  // The existing recovery interval starts after the crash command returns.
  // Load, heading and frame readiness share it; none resets the deadline.
  const recoveryDeadline = Date.now() + 15_000;
  try {
    // Do not send renderer IPC in the interval between killing the old process
    // and loading its replacement. Such a query can hang on the dead frame.
    await eventually(
      () =>
        inspector.evaluate(
          `globalThis.__smokeLifecycle.some(event => event.event === 'render-process-gone' && event.at >= globalThis.__smokeCrashAt) && globalThis.__smokeLifecycle.some(event => event.event === 'did-finish-load' && event.at >= globalThis.__smokeCrashAt && event.pid > 0 && event.pid !== globalThis.__smokeBeforeCrashPid) && !globalThis.__smokeWindow.webContents.isCrashed() && !globalThis.__smokeWindow.webContents.isLoadingMainFrame()`,
        ),
      true,
      recoveryDeadline,
    );
    await eventually(
      () => inspector.renderer(`document.querySelector('h1')?.textContent`),
      'Workspace',
      recoveryDeadline,
    );
    assert.deepEqual(
      await inspector.renderer('window.ariadne.getShellInfo()'),
      {
        apiVersion: 1,
        platform: 'desktop',
      },
    );
    const recoveredPid = await inspector.evaluate(
      'globalThis.__smokeWindow.webContents.getOSProcessId()',
    );
    assert.ok(typeof recoveredPid === 'number' && recoveredPid > 0);
    await screenshot(inspector, 'crash-recovered.png', 'Workspace', {
      pid: recoveredPid,
      deadline: recoveryDeadline,
    });
    // Exercise the replacement's own input handling without focusing/showing it.
    // A painted heading alone does not establish that recovery is usable.
    for (let tab = 0; tab < 20; tab += 1) {
      if (
        (await inspector.renderer(
          'document.activeElement?.getAttribute("href")',
        )) === '#/items/sample-01'
      )
        break;
      await inspector.evaluate(
        `globalThis.__smokeWindow.webContents.sendInputEvent({type:'keyDown',keyCode:'Tab'}); globalThis.__smokeWindow.webContents.sendInputEvent({type:'keyUp',keyCode:'Tab'}); undefined`,
      );
      await delay(40);
    }
    assert.equal(
      await inspector.renderer('document.activeElement?.getAttribute("href")'),
      '#/items/sample-01',
    );
    await inspector.evaluate(
      `globalThis.__smokeWindow.webContents.sendInputEvent({type:'keyDown',keyCode:'Return'}); globalThis.__smokeWindow.webContents.sendInputEvent({type:'char',keyCode:'Return'}); globalThis.__smokeWindow.webContents.sendInputEvent({type:'keyUp',keyCode:'Return'}); undefined`,
    );
    await eventually(
      () => inspector.renderer(`document.querySelector('h1')?.textContent`),
      'A place to begin',
    );
    assert.equal(
      await inspector.renderer('location.hash'),
      '#/items/sample-01',
    );
    assert.equal(
      await inspector.renderer('document.activeElement?.tagName'),
      'H1',
    );
    assert.equal(
      await inspector.evaluate(
        'globalThis.__smokeWindow.webContents.getOSProcessId()',
      ),
      recoveredPid,
    );
    await screenshot(
      inspector,
      'crash-recovered-keyboard.png',
      'A place to begin',
    );
    evidenceDetails.recoveredKeyboard =
      'Tab/Enter opens the welcome item on the replacement PID without window activation';
  } finally {
    evidenceDetails.rendererCrash = await inspector.evaluate(
      `({crashAt:globalThis.__smokeCrashAt,beforePid:globalThis.__smokeBeforeCrashPid,afterPid:globalThis.__smokeWindow.webContents.getOSProcessId(),isCrashed:globalThis.__smokeWindow.webContents.isCrashed(),isLoadingMainFrame:globalThis.__smokeWindow.webContents.isLoadingMainFrame(),url:globalThis.__smokeWindow.webContents.getURL(),dialogs:globalThis.__smokeDialogs,lifecycle:globalThis.__smokeLifecycle,retryChoice:'Inspector supplied Retry; native dialog interaction is not measured'})`,
    );
  }
  const dialogs = await inspector.evaluate('globalThis.__smokeDialogs');
  assert.ok(Array.isArray(dialogs) && dialogs.length === 1);
  return {
    renderer: evidenceDetails.renderer,
    bridge,
    restrictions,
    navigation,
    downloads,
    rendererCrash: evidenceDetails.rendererCrash,
    beforeCrash: evidenceDetails.beforeCrash,
    recoveredKeyboard: evidenceDetails.recoveredKeyboard,
    keyboardRecovery:
      'Enter opens example; Tab focuses Retry; Enter restores sample',
  };
}

try {
  for (const path of [
    'dist/desktop/main.cjs',
    'dist/preload/index.cjs',
    'dist/renderer/index.html',
    ...(await readdir('dist/renderer/assets')).map(
      (name) => `dist/renderer/assets/${name}`,
    ),
  ]) {
    artifacts[path] = createHash('sha256')
      .update(await readFile(path))
      .digest('hex');
  }
  for (let launch = 1; launch <= 3; launch += 1) {
    const logs: string[] = [];
    let inspector: DesktopInspector | undefined;
    let assertionFailure: { error: unknown } | undefined;
    const started = performance.now();
    try {
      inspector = await DesktopInspector.launch(
        resolve(
          'node_modules/electron/dist',
          process.platform === 'win32' ? 'electron.exe' : 'electron',
        ),
        resolve('dist/desktop/main.cjs'),
        resolve(evidence, `profile-${String(launch)}`),
        logs,
      );
      const desktop = inspector;
      const mainReadyDeadline = Date.now() + 15_000;
      while (
        (await desktop.evaluate(
          `typeof process.mainModule?.require === 'function'`,
        )) !== true
      ) {
        if (Date.now() >= mainReadyDeadline)
          throw new Error(
            'Electron main module did not initialize within 15 seconds',
          );
        await delay(50);
      }
      await desktop.evaluate(
        `globalThis.__smokeElectron = process.mainModule.require('electron'); undefined`,
      );
      await eventually(
        () =>
          desktop.evaluate(
            `globalThis.__smokeElectron.BrowserWindow.getAllWindows().some(window => !window.webContents.isLoading())`,
          ),
        true,
      );
      await desktop.evaluate(
        `globalThis.__smokeWindow = globalThis.__smokeElectron.BrowserWindow.getAllWindows()[0]; undefined`,
      );
      await eventually(
        () => desktop.renderer(`document.querySelector('h1')?.textContent`),
        'Workspace',
      );
      await eventually(
        () => desktop.evaluate('globalThis.__smokeWindow.isVisible()'),
        true,
      );
      assert.deepEqual(
        await desktop.renderer('window.ariadne.getShellInfo()'),
        { apiVersion: 1, platform: 'desktop' },
      );
      const startupMs = performance.now() - started;
      const preferences = await desktop.evaluate(
        'globalThis.__smokeWindow.webContents.getLastWebPreferences()',
      );
      assert.ok(preferences && typeof preferences === 'object');
      for (const key of ['sandbox', 'contextIsolation', 'webSecurity'])
        assert.ok(
          key in preferences &&
            preferences[key as keyof typeof preferences] === true,
        );
      await delay(2_000);
      const metrics = await desktop.evaluate(
        'globalThis.__smokeElectron.app.getAppMetrics()',
      );
      assert.ok(Array.isArray(metrics));
      assert.ok(
        metrics.some(
          (metric: unknown) =>
            metric &&
            typeof metric === 'object' &&
            'type' in metric &&
            metric.type === 'Tab' &&
            'sandboxed' in metric &&
            metric.sandboxed === true,
        ),
      );
      const observation: Record<string, unknown> = {
        launch,
        startupMs,
        idleAfterMs: 2_000,
        metrics,
        versions: await desktop.evaluate('process.versions'),
        assertions: 'incomplete',
      };
      results.push(observation);
      const evidenceDetails: Record<string, unknown> = {};
      observation.assertions = evidenceDetails;
      const assertions =
        launch === 1
          ? await exercise(desktop, evidenceDetails)
          : { relaunch: 'Workspace and typed bridge available' };
      observation.assertions = assertions;
      completion.completePhase(`launch-${String(launch)}`);
    } catch (error) {
      assertionFailure = { error };
    }
    await finalizeDesktopPhase(assertionFailure, async () => {
      await inspector?.close();
      await writeFile(
        resolve(evidence, `launch-${String(launch)}.log`),
        logs.join(''),
      );
      await writeFile(
        resolve(evidence, 'results.json'),
        JSON.stringify(
          {
            platform: process.platform,
            node: process.version,
            system: {
              architecture: arch(),
              release: release(),
              cpu: cpus()[0]?.model,
              totalMemoryBytes: totalmem(),
            },
            artifacts,
            completion,
            measurement:
              'Observed fresh-profile launch to visible Workspace and bridge response, includes inspector attachment/polling; idle workingSetSize is Electron per-process KiB, not private bytes. Three sequential runs; not a statistical benchmark.',
            results,
          },
          null,
          2,
        ),
      );
    });
  }
  completion.assertComplete();
  console.log(`Desktop smoke passed. Evidence: ${evidence}`);
} catch (error) {
  try {
    await writeFile(
      resolve(evidence, 'failure.txt'),
      inspect(error, { depth: null }),
    );
  } catch (writeError) {
    console.error('Could not persist desktop failure:', writeError);
  }
  console.error(`Desktop smoke failed. Evidence: ${evidence}`);
  throw error;
}
