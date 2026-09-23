import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import type { DesktopBridge, NoteView } from '../../src/contracts/index.ts';

const itemId = '12345678-1234-4234-8234-123456789abc';

declare global {
  interface Window {
    __noteErrorRecover?: () => void;
  }
}

async function tabTo(page: Page, target: Locator): Promise<void> {
  for (let step = 0; step < 40; step += 1) {
    if (await target.evaluate((element) => element === document.activeElement))
      return;
    await page.keyboard.press('Tab');
  }
  throw new Error(`Tab did not reach ${target.toString()}`);
}

async function installBridge(page: Page, outcome: 'missing' | 'reject-once') {
  await page.addInitScript(
    ({ itemId, outcome }) => {
      let recovered = false;
      const note: NoteView = {
        itemId,
        title: 'Recovered note',
        revision: 1,
        createdAt: '2026-09-22T10:00:00.000Z',
        updatedAt: '2026-09-22T10:00:00.000Z',
        editor: {
          formatVersion: 1,
          document: { type: 'doc', content: [{ type: 'paragraph' }] },
        },
      };
      const bridge: Pick<
        DesktopBridge,
        'getAppearance' | 'listNotes' | 'readNote' | 'onNoteChange'
      > = {
        getAppearance: () =>
          Promise.resolve({
            version: 1,
            density: 'comfortable',
            textSize: 'standard',
          }),
        listNotes: () => Promise.resolve([]),
        readNote: () => {
          if (outcome === 'missing')
            return Promise.resolve({ status: 'missing' });
          if (!recovered) {
            return Promise.reject(new Error('Synthetic read failure'));
          }
          return Promise.resolve({ status: 'ready', note });
        },
        onNoteChange: () => () => {},
      };
      Object.assign(window, {
        ariadne: bridge,
        __noteErrorRecover: () => {
          recovered = true;
        },
      });
    },
    { itemId, outcome },
  );
}

test('missing UUID note has a focused heading and keyboard route home', async ({
  page,
}) => {
  await installBridge(page, 'missing');
  await page.goto(`/#/items/${itemId}`);
  const main = page.getByRole('main');
  await expect(
    main.getByRole('heading', { name: 'Note unavailable', level: 1 }),
  ).toBeFocused();
  await expect(main.getByRole('alert')).toContainText(
    'This note was not found.',
  );
  await expect(main.getByRole('button', { name: 'Retry opening' })).toHaveCount(
    0,
  );
  const returnLink = main.getByRole('link', { name: 'Return to Workspace' });
  await tabTo(page, returnLink);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#\/$/);
  await expect(
    main.getByRole('heading', { name: 'Workspace', level: 1 }),
  ).toBeFocused();
});

test('rejected UUID note read has keyboard retry and title focus after recovery', async ({
  page,
}) => {
  await installBridge(page, 'reject-once');
  await page.goto(`/#/items/${itemId}`);
  const main = page.getByRole('main');
  await expect(
    main.getByRole('heading', { name: 'Could not open note', level: 1 }),
  ).toBeFocused();
  await expect(main.getByRole('alert')).toContainText(
    'Could not open this note.',
  );
  await expect(
    main.getByRole('link', { name: 'Return to Workspace' }),
  ).toHaveAttribute('href', '#/');
  const retry = main.getByRole('button', { name: 'Retry opening' });
  await tabTo(page, retry);
  await page.evaluate(() => {
    if (!window.__noteErrorRecover) throw new Error('Missing note retry hook');
    window.__noteErrorRecover();
  });
  await page.keyboard.press('Enter');
  const title = main.getByRole('textbox', { name: 'Title' });
  await expect(title).toHaveValue('Recovered note');
  await expect(title).toBeFocused();
});
