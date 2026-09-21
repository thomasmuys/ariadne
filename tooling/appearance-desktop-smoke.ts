import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { DesktopInspector } from './desktop-inspector.ts';
import { hashTree } from './native-package.ts';
import { desktopSmokePage, smokeWait } from './smoke-scenario.ts';

const evidence = await mkdtemp(resolve(tmpdir(), 'AriadneAppearance-'));
const logs: string[] = [];
async function launch() {
  const desktop = await DesktopInspector.launch(
    resolve('node_modules/electron/dist/electron.exe'),
    resolve('dist/desktop/main.cjs'),
    resolve(evidence, 'profile'),
    logs,
  );
  try {
    const deadline = Date.now() + 15000;
    while (
      (await desktop.evaluate(
        "typeof process.mainModule?.require === 'function'",
      )) !== true
    ) {
      if (Date.now() > deadline) throw new Error('Main process unavailable');
      await delay(50);
    }
    await desktop.evaluate(
      "globalThis.__smokeElectron = process.mainModule.require('electron'); undefined",
    );
    while (
      (await desktop.evaluate(
        'globalThis.__smokeElectron.BrowserWindow.getAllWindows().some(w => !w.webContents.isLoading())',
      )) !== true
    ) {
      if (Date.now() > deadline) throw new Error('Window unavailable');
      await delay(50);
    }
    await desktop.evaluate(
      'globalThis.__smokeWindow = globalThis.__smokeElectron.BrowserWindow.getAllWindows()[0]; undefined',
    );
    await smokeWait(
      desktopSmokePage(desktop),
      "document.querySelector('h1')?.textContent",
      'Workspace',
    );
    return desktop;
  } catch (error) {
    await desktop.close();
    throw error;
  }
}
let desktop: DesktopInspector | undefined;
try {
  desktop = await launch();
  let page = desktopSmokePage(desktop);
  for (
    let i = 0;
    i < 20 &&
    (await page.read(
      "document.activeElement?.textContent === 'Appearance'",
    )) !== true;
    i++
  )
    await page.press('Tab');
  await smokeWait(page, 'document.activeElement?.textContent', 'Appearance');
  await page.press('Enter');
  await smokeWait(
    page,
    "document.activeElement?.getAttribute('value')",
    'comfortable',
  );
  // Native keyboard events select compact spacing and the largest text option.
  await desktop.evaluate(
    "globalThis.__smokeWindow.webContents.sendInputEvent({type:'keyDown',keyCode:'Down'}); globalThis.__smokeWindow.webContents.sendInputEvent({type:'keyUp',keyCode:'Down'}); undefined",
  );
  await smokeWait(page, 'document.documentElement.dataset.density', 'compact');
  await page.press('Tab');
  for (let i = 0; i < 2; i++) {
    await desktop.evaluate(
      "globalThis.__smokeWindow.webContents.sendInputEvent({type:'keyDown',keyCode:'Down'}); globalThis.__smokeWindow.webContents.sendInputEvent({type:'keyUp',keyCode:'Down'}); undefined",
    );
    await delay(50);
  }
  await smokeWait(
    page,
    'document.documentElement.dataset.textSize',
    'extra-large',
  );
  await smokeWait(
    page,
    "document.querySelector('.appearance-dialog [role=status]')?.textContent",
    'Preferences saved on this device.',
  );
  await desktop.evaluate(
    'globalThis.__smokeWindow.setSize(480,400); globalThis.__smokeWindow.webContents.setZoomFactor(2); undefined',
  );
  await delay(200);
  assert.equal(
    await page.read(
      "(() => { const button = document.querySelector('.appearance-dialog .dialog-actions button'); const r = button.getBoundingClientRect(); const dialog = document.querySelector('.appearance-dialog').getBoundingClientRect(); return r.bottom <= dialog.bottom && r.x >= 0 && r.y >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; })()",
    ),
    true,
  );
  const screenshot = await desktop.evaluate(
    "globalThis.__smokeWindow.webContents.capturePage().then(image => image.toPNG().toString('base64'))",
  );
  assert.equal(typeof screenshot, 'string');
  await writeFile(
    resolve(evidence, 'appearance-150-text-200-zoom.png'),
    Buffer.from(String(screenshot), 'base64'),
  );
  await desktop.close();
  desktop = await launch();
  page = desktopSmokePage(desktop);
  await smokeWait(page, 'document.documentElement.dataset.density', 'compact');
  await smokeWait(
    page,
    'document.documentElement.dataset.textSize',
    'extra-large',
  );
  assert.deepEqual(await page.read('window.ariadne.getAppearance()'), {
    version: 1,
    density: 'compact',
    textSize: 'extra-large',
  });
  await writeFile(
    resolve(evidence, 'result.json'),
    JSON.stringify(
      {
        result: 'passed',
        distribution: await hashTree(resolve('dist')),
        observations: [
          'native keyboard selection',
          '150% text with 200% desktop zoom keeps Done visible',
          'same-profile process restart retains preferences',
        ],
      },
      null,
      2,
    ),
  );
  console.log(evidence);
} finally {
  await desktop?.close();
  await writeFile(resolve(evidence, 'logs.txt'), logs.join(''));
}
