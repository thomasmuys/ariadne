// @vitest-environment jsdom
import { act, createElement, Fragment } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { NoteView } from '../src/contracts/index.ts';
import { NoteEditor, NoteUnloadGuard } from '../src/renderer/editor/note.tsx';

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
const itemId = crypto.randomUUID();
function note(revision: number, title: string): NoteView {
  return {
    itemId,
    title,
    revision,
    createdAt: '2026-09-22T10:00:00.000Z',
    updatedAt: '2026-09-22T10:00:00.000Z',
    editor: {
      formatVersion: 1,
      document: { type: 'doc', content: [{ type: 'paragraph' }] },
    },
  };
}

it('guards close after navigating away from a draft or a recoverable previous copy', async () => {
  let current = note(1, 'Original');
  Object.defineProperty(window, 'ariadne', {
    configurable: true,
    value: {
      readNote: () => Promise.resolve({ status: 'ready', note: current }),
      onNoteChange: () => () => {},
    },
  });
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const render = async (showNote: boolean) => {
    await act(async () => {
      root.render(
        createElement(
          Fragment,
          null,
          createElement(NoteUnloadGuard),
          showNote ? createElement(NoteEditor, { itemId }) : null,
        ),
      );
      await Promise.resolve();
    });
  };
  const rename = async (value: string) => {
    const input = container.querySelector<HTMLInputElement>('#note-title');
    const descriptor = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    );
    if (!input || !descriptor?.set) throw new Error('Missing note title input');
    const setValue = descriptor.set.bind(input);
    await act(async () => {
      setValue(value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await Promise.resolve();
    });
  };
  const unloadPrevented = () => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };
  try {
    await render(true);
    expect(unloadPrevented()).toBe(false);
    await rename('Unsaved local draft');
    await render(false);
    expect(unloadPrevented()).toBe(true);

    await render(true);
    current = note(2, 'Accepted elsewhere');
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      await Promise.resolve();
    });
    const openNewer = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent === 'Open newer revision',
    );
    if (!openNewer) throw new Error('Missing newer revision action');
    await act(async () => {
      openNewer.click();
      await Promise.resolve();
    });
    expect(
      container.querySelector<HTMLInputElement>('#note-title')?.value,
    ).toBe('Accepted elsewhere');
    await render(false);
    expect(unloadPrevented()).toBe(true);
  } finally {
    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
    container.remove();
    Reflect.deleteProperty(window, 'ariadne');
    vi.unstubAllGlobals();
  }
});
