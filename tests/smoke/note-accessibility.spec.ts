import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import type {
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

      const bridge: Pick<
        DesktopBridge,
        | 'getAppearance'
        | 'listNotes'
        | 'executeNote'
        | 'readNote'
        | 'onNoteChange'
      > = {
        getAppearance: () =>
          Promise.resolve({
            version: 1,
            density: 'comfortable',
            textSize: 'standard',
          }),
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
  const main = page.getByRole('main');
  const workspaceHeading = main.getByRole('heading', {
    name: 'Workspace',
    level: 1,
  });
  await expect(workspaceHeading).toBeFocused();
  await expect(main.getByRole('status')).toContainText('Could not load notes.');

  const retry = main.getByRole('button', { name: 'Retry loading notes' });
  await tabTo(page, retry);
  await expect(retry).toBeFocused();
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
  await tabTo(page, create);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`#/items/${itemId}$`));
  const title = main.getByRole('textbox', { name: 'Title' });
  await expect(title).toBeFocused();
  await page.keyboard.press('Control+A');
  await page.keyboard.type('Keyboard note');
  await page.keyboard.press('Enter');

  const editor = main.getByRole('textbox', { name: 'Note editor' });
  await expect(editor).toBeFocused();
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

  const returnLink = main.getByRole('link', { name: 'Return to Workspace' });
  await tabTo(page, returnLink);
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
