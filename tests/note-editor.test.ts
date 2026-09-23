// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type {
  DesktopBridge,
  NoteCommandInput,
  NoteChange,
  NoteView,
  NoteWriteResult,
} from '../src/contracts/index.ts';
import { NoteEditor } from '../src/renderer/editor/note.tsx';

let itemId: string;
function note(revision: number, title: string): NoteView {
  return {
    itemId,
    title,
    revision,
    createdAt: '2026-09-22T10:00:00.000Z',
    updatedAt: '2026-09-22T10:00:00.000Z',
    editor: {
      formatVersion: 1,
      document: {
        type: 'doc',
        content: [
          { type: 'paragraph', content: [{ type: 'text', text: title }] },
        ],
      },
    },
  };
}
let container: HTMLDivElement;
let root: Root;
let commands: NoteCommandInput[];
let current: NoteView;
let nextWrite: NoteWriteResult;
let deferWrite: boolean;
let resolveWrite: ((result: NoteWriteResult) => void) | null;
let notify: ((change: NoteChange) => void) | null;
let failReadOnce: boolean;
let readMissing: boolean;
let deferRead: boolean;
let resolveRead: (() => void) | null;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  itemId = crypto.randomUUID();
  commands = [];
  current = note(1, 'Original');
  nextWrite = { status: 'retryable', reason: 'Try again' };
  deferWrite = false;
  resolveWrite = null;
  notify = null;
  failReadOnce = false;
  readMissing = false;
  deferRead = false;
  resolveRead = null;
  const bridge = {
    readNote: () => {
      if (readMissing) return Promise.resolve({ status: 'missing' as const });
      if (failReadOnce) {
        failReadOnce = false;
        return Promise.reject(new Error('Read failed'));
      }
      if (deferRead)
        return new Promise((resolve) => {
          resolveRead = () => {
            resolve({ status: 'ready' as const, note: current });
          };
        });
      return Promise.resolve({ status: 'ready' as const, note: current });
    },
    executeNote: (command: NoteCommandInput) => {
      commands.push(command);
      if (deferWrite)
        return new Promise<NoteWriteResult>((resolve) => {
          resolveWrite = resolve;
        });
      return Promise.resolve(nextWrite);
    },
    onNoteChange: (listener: (change: NoteChange) => void) => {
      notify = listener;
      return () => {
        notify = null;
      };
    },
    noteChanges: () => Promise.resolve([]),
  } as unknown as DesktopBridge;
  Object.defineProperty(window, 'ariadne', {
    configurable: true,
    value: bridge,
  });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => {
    root.unmount();
    await Promise.resolve();
  });
  container.remove();
  Reflect.deleteProperty(window, 'ariadne');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
async function mount() {
  await act(async () => {
    root.render(createElement(NoteEditor, { itemId }));
    await Promise.resolve();
  });
}
async function rename(value: string) {
  const input = container.querySelector<HTMLInputElement>('#note-title');
  if (!input) throw new Error('Missing title');
  await act(async () => {
    const descriptor = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    );
    if (!descriptor?.set) throw new Error('Missing native input setter');
    descriptor.set.bind(input)(value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await Promise.resolve();
  });
}
async function click(label: string) {
  const button = Array.from(container.querySelectorAll('button')).find(
    (value) => value.textContent === label,
  );
  if (!button) throw new Error(`Missing button ${label}`);
  await act(async () => {
    button.click();
    await Promise.resolve();
  });
}

it('offers a focused unavailable heading and a workspace route for a missing note', async () => {
  readMissing = true;
  await mount();
  const heading = container.querySelector('h1');
  expect(heading?.textContent).toBe('Note unavailable');
  expect(document.activeElement).toBe(heading);
  expect(container.querySelector('[role="alert"]')?.textContent).toContain(
    'This note was not found.',
  );
  expect(
    container.querySelector<HTMLAnchorElement>('a[href="#/"]')?.textContent,
  ).toBe('Return to Workspace');
  expect(container.querySelector('button')).toBeNull();
});

it('offers a focused error and retry, then focuses the recovered note title', async () => {
  failReadOnce = true;
  await mount();
  const heading = container.querySelector('h1');
  expect(heading?.textContent).toBe('Could not open note');
  expect(document.activeElement).toBe(heading);
  expect(container.querySelector('[role="alert"]')?.textContent).toContain(
    'Could not open this note.',
  );
  expect(
    container.querySelector<HTMLAnchorElement>('a[href="#/"]')?.textContent,
  ).toBe('Return to Workspace');
  await click('Retry opening');
  expect(container.querySelector<HTMLInputElement>('#note-title')?.value).toBe(
    'Original',
  );
  expect(document.activeElement).toBe(
    container.querySelector<HTMLInputElement>('#note-title'),
  );
});

it('keeps the original expected revision for a cached draft after navigation and a remote save', async () => {
  await mount();
  await rename('My unsaved draft');
  await act(async () => {
    root.render(null);
    await Promise.resolve();
  });
  current = note(2, 'Remote revision');
  await mount();
  expect(container.textContent).toContain('Newer revision available');
  expect(container.querySelector<HTMLInputElement>('#note-title')?.value).toBe(
    'My unsaved draft',
  );
  await click('Save note');
  expect(commands[0]).toMatchObject({
    kind: 'save',
    expectedRevision: 1,
    title: 'My unsaved draft',
  });
});

it('retains an uncertain request key but allows a corrected command after a definitive invalid result', async () => {
  await mount();
  await rename('First edit');
  await click('Save note');
  expect(container.textContent).toContain('Try again');
  await click('Retry save');
  expect(commands[1]).toEqual(commands[0]);
  nextWrite = { status: 'invalid', reason: 'Fix the title' };
  await click('Retry save');
  await rename('Corrected edit');
  await click('Save note');
  expect(commands[3]).toMatchObject({ title: 'Corrected edit' });
  expect(commands[3]?.idempotencyKey).not.toBe(commands[0]?.idempotencyKey);
});

it('restoring a local draft after opening a newer revision keeps the older base', async () => {
  await mount();
  await rename('My local draft');
  current = note(2, 'Remote revision');
  await act(async () => {
    window.dispatchEvent(new Event('focus'));
    await Promise.resolve();
  });
  await click('Open newer revision');
  expect(container.querySelector<HTMLInputElement>('#note-title')?.value).toBe(
    'Remote revision',
  );
  expect(document.activeElement).toBe(
    container.querySelector<HTMLInputElement>('#note-title'),
  );
  await click('Restore local draft');
  expect(container.querySelector<HTMLInputElement>('#note-title')?.value).toBe(
    'My local draft',
  );
  expect(document.activeElement).toBe(
    container.querySelector<HTMLInputElement>('#note-title'),
  );
  await click('Save note');
  expect(commands[0]).toMatchObject({
    expectedRevision: 1,
    title: 'My local draft',
  });
});

it('retains the previous local draft after opening newer work and navigating away', async () => {
  await mount();
  await rename('Draft before remote update');
  current = note(2, 'Accepted remote');
  await act(async () => {
    window.dispatchEvent(new Event('focus'));
    await Promise.resolve();
  });
  await click('Open newer revision');
  await act(async () => {
    root.render(null);
    await Promise.resolve();
  });
  await mount();
  expect(container.textContent).toContain('Previous local drafts');
  await click('Restore local draft');
  expect(container.querySelector<HTMLInputElement>('#note-title')?.value).toBe(
    'Draft before remote update',
  );
  await click('Save note');
  expect(commands[0]).toMatchObject({
    expectedRevision: 1,
    title: 'Draft before remote update',
  });
});

it('keeps edits typed during an in-flight save and blocks a second save until the result is known', async () => {
  await mount();
  await rename('First edit');
  deferWrite = true;
  await click('Save note');
  expect(commands).toHaveLength(1);
  await rename('Second edit while saving');
  const saveButton = Array.from(container.querySelectorAll('button')).find(
    (button) => button.textContent === 'Saving…',
  );
  expect(saveButton?.disabled).toBe(true);
  await act(async () => {
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true }),
    );
    await Promise.resolve();
  });
  expect(commands).toHaveLength(1);
  const command = commands[0];
  if (!command || command.kind !== 'save')
    throw new Error('Missing save command');
  current = { ...note(2, 'First edit'), editor: command.editor };
  await act(async () => {
    resolveWrite?.({ status: 'saved', note: current, sequence: 2 });
    await Promise.resolve();
  });
  await act(async () => {
    root.render(null);
    await Promise.resolve();
  });
  deferWrite = false;
  await mount();
  expect(container.querySelector<HTMLInputElement>('#note-title')?.value).toBe(
    'Second edit while saving',
  );
  await click('Save note');
  expect(commands[1]).toMatchObject({
    kind: 'save',
    expectedRevision: 2,
    title: 'Second edit while saving',
  });
});

it('keeps a newer remounted draft when an earlier save replies after navigation', async () => {
  await mount();
  await rename('First edit');
  deferWrite = true;
  await click('Save note');
  const first = commands[0];
  if (!first || first.kind !== 'save') throw new Error('Missing first save');
  await act(async () => {
    root.render(null);
    await Promise.resolve();
  });
  await mount();
  await rename('Later draft');
  current = { ...note(2, 'First edit'), editor: first.editor };
  await act(async () => {
    resolveWrite?.({ status: 'saved', note: current, sequence: 2 });
    await Promise.resolve();
  });
  expect(container.querySelector<HTMLInputElement>('#note-title')?.value).toBe(
    'Later draft',
  );
  expect(container.textContent).toContain('based on revision 2');
  expect(container.textContent).toContain('Save note');
  await act(async () => {
    root.render(null);
    await Promise.resolve();
  });
  await mount();
  expect(container.querySelector<HTMLInputElement>('#note-title')?.value).toBe(
    'Later draft',
  );
  deferWrite = false;
  await click('Save note');
  expect(commands[1]).toMatchObject({
    kind: 'save',
    expectedRevision: 2,
    title: 'Later draft',
  });
});

it('shows a retryable update error when a postcommit notification reread fails', async () => {
  await mount();
  failReadOnce = true;
  await act(async () => {
    notify?.({ itemId, revision: 2, sequence: 2 });
    await Promise.resolve();
  });
  expect(container.querySelector('[role="alert"]')?.textContent).toContain(
    'Could not check for newer revisions',
  );
  current = note(2, 'Remote revision');
  await click('Retry checking updates');
  expect(container.querySelector('[role="alert"]')).toBeNull();
  expect(container.textContent).toContain('Newer revision available');
});

it('does not present the accepted own save as a newer revision when a notification reread finishes late', async () => {
  await mount();
  await rename('My save');
  deferRead = true;
  deferWrite = true;
  await click('Save note');
  const command = commands[0];
  if (!command || command.kind !== 'save')
    throw new Error('Missing save command');
  current = { ...note(2, 'My save'), editor: command.editor };
  await act(async () => {
    notify?.({ itemId, revision: 2, sequence: 2 });
    await Promise.resolve();
  });
  expect(resolveRead).not.toBeNull();
  await act(async () => {
    resolveWrite?.({ status: 'saved', note: current, sequence: 2 });
    await Promise.resolve();
  });
  await act(async () => {
    resolveRead?.();
    await Promise.resolve();
  });
  expect(container.textContent).toContain('Saved · revision 2');
  expect(
    container.querySelector('[aria-label="Newer note revision"]'),
  ).toBeNull();
});
