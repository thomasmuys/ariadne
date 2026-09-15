import { test, expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { hashTree } from '../../tooling/native-package.ts';
import { runSmokeScenario } from '../../tooling/smoke-scenario.ts';

test('production browser workspace supports navigation and keyboard recovery', async ({
  page,
  browser,
}, info) => {
  const consoleMessages: string[] = [];
  const errors: string[] = [];
  const completed: string[] = [];
  page.on('console', (message) => {
    consoleMessages.push(`${message.type()}: ${message.text()}`);
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('requestfailed', (request) =>
    errors.push(
      `${request.url()}: ${request.failure()?.errorText ?? 'request failed'}`,
    ),
  );
  page.on('response', (response) => {
    if (response.status() >= 400)
      errors.push(`${String(response.status())}: ${response.url()}`);
  });
  try {
    await info.attach('renderer-manifest', {
      body: JSON.stringify(await hashTree(resolve('dist/renderer')), null, 2),
      contentType: 'application/json',
    });
    const response = await page.goto('/');
    expect(response?.ok()).toBe(true);
    expect(await page.title()).toBe('Ariadne');
    expect(await page.evaluate('typeof window.ariadne')).toBe('undefined');
    await runSmokeScenario(
      {
        read: async (expression): Promise<unknown> => page.evaluate(expression),
        press: (key) => page.keyboard.press(key),
      },
      async (name) => {
        await page.screenshot({ path: info.outputPath(`${name}.png`) });
      },
      completed,
    );
    expect(errors).toEqual([]);
  } finally {
    const path = info.outputPath('observations.json');
    await writeFile(
      path,
      JSON.stringify(
        { browser: browser.version(), completed, errors, consoleMessages },
        null,
        2,
      ) + '\n',
    );
    await info.attach('observations', {
      path,
      contentType: 'application/json',
    });
  }
});
