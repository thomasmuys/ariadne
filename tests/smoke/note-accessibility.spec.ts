import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import type {
  AppearancePreferences,
  DesktopBridge,
  NoteCommandInput,
  NoteView,
} from '../../src/contracts/index.ts';

interface NoteHarness {
  recoverList(): void;
  holdNextList(): void;
  releaseList(): void;
  snapshot(): {
    readonly listCalls: number;
    readonly heldList: boolean;
    readonly commands: readonly NoteCommandInput[];
    readonly note: NoteView | null;
  };
}

declare global {
  interface Window {
    __noteHarness: NoteHarness;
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

async function expectReflow(page: Page, action: Locator): Promise<void> {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await tabTo(page, action);
  await expect(action).toBeFocused();
  const box = await action.boundingBox();
  expect(box).not.toBeNull();
  if (!box) return;
  const viewport = page.viewportSize();
  expect(viewport).not.toBeNull();
  if (!viewport) return;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
}

test('native notes recover, save, and restore focus with the keyboard', async ({
  page,
}) => {
  const itemId = '12345678-1234-4234-8234-123456789abc';
  await page.addInitScript(
    ({ itemId }) => {
      let note: NoteView | null = null;
      let listCalls = 0;
      let sequence = 0;
      let listUnavailable = true;
      let holdNextList = false;
      let releaseHeldList: (() => void) | null = null;
      const commands: NoteCommandInput[] = [];
      const timestamp = '2026-01-01T00:00:00.000Z';
      let appearance: AppearancePreferences = {
        version: 1,
        density: 'comfortable',
        textSize: 'standard',
      };

      const bridge: Pick<
        DesktopBridge,
        | 'getAppearance'
        | 'setAppearance'
        | 'listNotes'
        | 'executeNote'
        | 'readNote'
        | 'onNoteChange'
      > = {
        getAppearance: () => Promise.resolve(appearance),
        setAppearance: (value) => {
          appearance = value;
          return Promise.resolve(undefined);
        },
        listNotes: async () => {
          listCalls += 1;
          if (listUnavailable) throw new Error('Synthetic list failure');
          if (holdNextList) {
            holdNextList = false;
            await new Promise<void>((resolve) => {
              releaseHeldList = resolve;
            });
          }
          return note ? [{ status: 'ready', note }] : [];
        },
        executeNote: (command) => {
          commands.push(structuredClone(command));
          if (command.kind === 'create') {
            if (note) throw new Error('Unexpected create command');
            note = {
              itemId,
              title: command.title,
              editor: command.editor,
              revision: 1,
              createdAt: timestamp,
              updatedAt: timestamp,
            };
          } else {
            if (
              !note ||
              command.itemId !== itemId ||
              command.expectedRevision !== note.revision
            )
              throw new Error('Unexpected save revision');
            note = {
              ...note,
              title: command.title,
              editor: command.editor,
              revision: note.revision + 1,
            };
          }
          sequence += 1;
          return Promise.resolve({ status: 'saved', note, sequence });
        },
        readNote: (requestedId) =>
          Promise.resolve(
            requestedId === itemId && note
              ? { status: 'ready', note }
              : { status: 'missing' },
          ),
        onNoteChange: () => () => {},
      };
      Object.assign(window, { ariadne: bridge });
      window.__noteHarness = {
        recoverList: () => {
          listUnavailable = false;
        },
        holdNextList: () => {
          holdNextList = true;
        },
        releaseList: () => {
          if (!releaseHeldList) throw new Error('No held list request');
          releaseHeldList();
          releaseHeldList = null;
        },
        snapshot: () => ({
          listCalls,
          heldList: releaseHeldList !== null,
          commands: structuredClone(commands),
          note: structuredClone(note),
        }),
      };
    },
    { itemId },
  );

  await page.goto('/');
  const standardBodySize = await page
    .locator('body')
    .evaluate((element) => parseFloat(getComputedStyle(element).fontSize));
  const main = page.getByRole('main');
  const workspaceHeading = main.getByRole('heading', {
    name: 'Workspace',
    level: 1,
  });
  await expect(workspaceHeading).toBeFocused();
  await expect(main.getByRole('status')).toContainText('Could not load notes.');

  const appearanceButton = page.getByRole('button', { name: 'Appearance' });
  await tabTo(page, appearanceButton);
  await page.keyboard.press('Enter');
  const appearanceDialog = page.getByRole('dialog', { name: 'Appearance' });
  await expect(
    appearanceDialog.getByRole('radio', { name: 'Comfortable' }),
  ).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(
    appearanceDialog.getByRole('radio', { name: 'Extra large (150%)' }),
  ).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(appearanceButton).toBeFocused();
  await page.setViewportSize({ width: 320, height: 800 });
  const retry = main.getByRole('button', { name: 'Retry loading notes' });
  await expectReflow(page, retry);
  await page.evaluate(() => {
    window.__noteHarness.recoverList();
  });
  await page.keyboard.press('Enter');
  await expect(
    main.getByText('No notes yet. Create one to begin writing.'),
  ).toBeVisible();
  await expect(
    main.getByRole('heading', { name: 'Your notes', level: 2 }),
  ).toBeFocused();

  const create = main.getByRole('button', { name: 'New note' });
  await expectReflow(page, create);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`#/items/${itemId}$`));
  const title = main.getByRole('textbox', { name: 'Title' });
  await expect(title).toBeFocused();
  expect(
    await title.evaluate((element) =>
      parseFloat(getComputedStyle(element).fontSize),
    ),
  ).toBe(standardBodySize * 1.5);
  await page.keyboard.press('Control+A');
  await page.keyboard.type('Keyboard note');
  await page.keyboard.press('Enter');

  const editor = main.getByRole('textbox', { name: 'Note editor' });
  await expect(editor).toBeFocused();
  for (const name of ['Save note', 'Undo', 'Redo'])
    await expectReflow(page, main.getByRole('button', { name, exact: true }));
  await tabTo(page, editor);
  await page.keyboard.type('Saved with the keyboard.');
  await expect(main.getByRole('status')).toContainText('Unsaved changes');
  await page.keyboard.press('Control+S');
  await expect(main.getByRole('status')).toContainText('Saved · revision 2');
  await expect(main.getByRole('status')).not.toContainText('Unsaved changes');

  const saved = await page.evaluate(() => window.__noteHarness.snapshot());
  expect(saved.commands).toHaveLength(2);
  expect(saved.commands[0]).toMatchObject({
    kind: 'create',
    expectedRevision: 0,
    title: 'Untitled note',
  });
  expect(saved.commands[1]).toMatchObject({
    kind: 'save',
    itemId,
    expectedRevision: 1,
    title: 'Keyboard note',
  });
  expect(saved.commands[0]?.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
  expect(saved.commands[1]?.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
  expect(saved.commands[1]?.idempotencyKey).not.toBe(
    saved.commands[0]?.idempotencyKey,
  );
  expect(saved.note?.revision).toBe(2);
  expect(JSON.stringify(saved.note?.editor)).toContain(
    'Saved with the keyboard.',
  );

  await tabTo(page, appearanceButton);
  await page.keyboard.press('Enter');
  await expect(
    appearanceDialog.getByRole('radio', { name: 'Comfortable' }),
  ).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(
    appearanceDialog.getByRole('radio', { name: 'Compact' }),
  ).toBeChecked();
  await page.keyboard.press('Tab');
  await page.keyboard.press('ArrowUp');
  await expect(
    appearanceDialog.getByRole('radio', { name: 'Large (125%)' }),
  ).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(appearanceButton).toBeFocused();
  await page.setViewportSize({ width: 320, height: 400 });
  await expectReflow(page, title);
  expect(
    await title.evaluate((element) =>
      parseFloat(getComputedStyle(element).fontSize),
    ),
  ).toBe(standardBodySize * 1.25);
  await expectReflow(page, main.getByRole('button', { name: 'Save note' }));

  const returnLink = main.getByRole('link', { name: 'Return to Workspace' });
  await expectReflow(page, returnLink);
  await page.evaluate(() => {
    window.__noteHarness.holdNextList();
  });
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#\/$/);
  await expect(workspaceHeading).toBeFocused();
  await expect
    .poll(() => page.evaluate(() => window.__noteHarness.snapshot().heldList))
    .toBe(true);
  const noteLink = main.getByRole('link', { name: 'Keyboard note' });
  await expect(noteLink).toHaveCount(0);
  await page.evaluate(() => {
    window.__noteHarness.releaseList();
  });
  await expect(noteLink).toBeFocused();
  await expect(main.getByText('revision 2')).toBeVisible();

  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`#/items/${itemId}$`));
  await expect(title).toBeFocused();
  await expect(title).toHaveValue('Keyboard note');
  await expect(editor).toContainText('Saved with the keyboard.');
  expect(
    (await page.evaluate(() => window.__noteHarness.snapshot())).commands,
  ).toHaveLength(2);
});
