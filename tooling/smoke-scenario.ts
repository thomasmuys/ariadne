import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import type { DesktopInspector } from './desktop-inspector.ts';

/** Only reads and real keyboard input: neither adapter dispatches DOM events. */
export interface SmokePage {
  read(expression: string): Promise<unknown>;
  press(key: 'Tab' | 'Enter' | 'Escape' | 'Shift+Tab'): Promise<void>;
}

export function desktopSmokePage(desktop: DesktopInspector): SmokePage {
  return {
    read: (expression) => desktop.renderer(expression),
    async press(key) {
      const event = {
        keyCode: key === 'Enter' ? 'Return' : key === 'Shift+Tab' ? 'Tab' : key,
        modifiers: key === 'Shift+Tab' ? ['shift'] : [],
      };
      await desktop.evaluate(`globalThis.__smokeWindow.focus();
        globalThis.__smokeWindow.webContents.sendInputEvent(${JSON.stringify({ ...event, type: 'keyDown' })});
        ${key === 'Enter' ? `globalThis.__smokeWindow.webContents.sendInputEvent(${JSON.stringify({ ...event, type: 'char' })});` : ''}
        globalThis.__smokeWindow.webContents.sendInputEvent(${JSON.stringify({ ...event, type: 'keyUp' })}); undefined`);
      await delay(40);
    },
  };
}

export async function smokeWait(
  page: SmokePage,
  expression: string,
  expected: unknown,
): Promise<void> {
  const deadline = performance.now() + 5_000;
  let actual: unknown;
  do {
    actual = await page.read(expression);
    if (JSON.stringify(actual) === JSON.stringify(expected)) return;
    await delay(30);
  } while (performance.now() < deadline);
  assert.deepEqual(actual, expected, expression);
}

async function tabTo(page: SmokePage, selector: string): Promise<void> {
  for (let step = 0; step < 20; step += 1) {
    if (
      (await page.read(
        `document.activeElement?.matches(${JSON.stringify(selector)})`,
      )) === true
    )
      return;
    await page.press('Tab');
  }
  assert.fail(`Keyboard Tab did not reach ${selector}`);
}

/** The same small accepted read-only workspace journey runs in both hosts. */
export async function runSmokeScenario(
  page: SmokePage,
  capture: (name: string) => Promise<void>,
  completed: string[],
): Promise<void> {
  const heading = "document.querySelector('h1')?.textContent";
  const focus = 'document.activeElement?.textContent?.trim()';
  await smokeWait(page, heading, 'Workspace');
  await smokeWait(page, 'document.activeElement?.tagName', 'H1');
  completed.push('workspace');
  await tabTo(page, 'a[href="#/items/sample-01"]');
  await smokeWait(
    page,
    'document.activeElement?.matches(":focus-visible")',
    true,
  );
  await capture('keyboard-focus');
  await page.press('Enter');
  await smokeWait(page, heading, 'A place to begin');
  await smokeWait(page, 'location.hash', '#/items/sample-01');
  await smokeWait(page, 'document.activeElement?.tagName', 'H1');
  await tabTo(page, 'main a[href="#/"]');
  await page.press('Enter');
  await smokeWait(page, heading, 'Workspace');
  await smokeWait(page, focus, 'A place to begin');
  completed.push('item-navigation-and-return-focus');

  await tabTo(page, '.help-trigger');
  await page.press('Enter');
  await smokeWait(page, focus, 'Keyboard guide');
  await page.press('Enter');
  await smokeWait(page, focus, 'Close');
  for (const key of ['Tab', 'Shift+Tab'] as const) {
    await page.press(key);
    await smokeWait(
      page,
      'document.querySelector("[role=dialog]")?.contains(document.activeElement)',
      true,
    );
  }
  await capture('keyboard-guide');
  await page.press('Escape');
  await smokeWait(
    page,
    'document.querySelector("[role=dialog]") === null',
    true,
  );
  await smokeWait(page, focus, 'Help');
  completed.push('dialog-keyboard-and-return-focus');

  await tabTo(page, 'a[href="#/items/sample-02"]');
  await page.press('Enter');
  await smokeWait(page, heading, 'This page could not be loaded');
  await tabTo(page, 'main button');
  await smokeWait(page, focus, 'Retry');
  await capture('recovery');
  await page.press('Enter');
  await smokeWait(page, heading, 'Back on track');
  await smokeWait(page, 'location.hash', '#/items/sample-02');
  await smokeWait(page, 'document.activeElement?.tagName', 'H1');
  completed.push('recovery');
  await capture('recovered');
}
