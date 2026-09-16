// @vitest-environment jsdom
import { Editor, getSchema } from '@tiptap/core';
import { act, createElement, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  editorExtensions,
  paragraph,
  sampleDocument,
} from '../src/renderer/editor/schema.ts';
import { ProofSession } from '../src/renderer/editor/session.ts';
import { App } from '../src/renderer/app.tsx';

const editors: Editor[] = [];
function editor(long = false) {
  const current = new Editor({
    element: document.createElement('div'),
    extensions: editorExtensions(),
    content: sampleDocument(long),
  });
  editors.push(current);
  return current;
}
const schema = getSchema(editorExtensions());
function doc(text: string) {
  return schema.nodeFromJSON({ type: 'doc', content: [paragraph(text)] });
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  // jsdom has no native clipboard constructor. HTML still goes through the
  // real ProseMirror paste parser; this event supplies only its event envelope.
  vi.stubGlobal('ClipboardEvent', class extends Event {});
  window.history.replaceState(null, '', '/');
});
afterEach(() => {
  for (const current of editors.splice(0)) current.destroy();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('formats a real text selection, undoes/redoes the edit and keeps table structure', () => {
  const current = editor();
  current.commands.setTextSelection({ from: 1, to: 7 });
  expect(current.commands.toggleBold()).toBe(true);
  expect(current.state.selection.from).toBe(1);
  expect(current.state.selection.to).toBe(7);
  expect(current.getHTML()).toContain('<strong>A litt</strong>');
  expect(current.commands.undo()).toBe(true);
  expect(current.getHTML()).not.toContain('<strong>');
  expect(current.commands.redo()).toBe(true);
  expect(current.getHTML()).toContain('<strong>A litt</strong>');
  let cellPosition = 0;
  current.state.doc.descendants((node, position) => {
    if (cellPosition === 0 && node.type.name === 'tableCell')
      cellPosition = position + 2;
  });
  current.commands.setTextSelection(cellPosition);
  expect(current.commands.addRowAfter()).toBe(true);
  expect(current.view.dom.querySelectorAll('tr')).toHaveLength(4);
  expect(current.commands.undo()).toBe(true);
  expect(current.view.dom.querySelectorAll('tr')).toHaveLength(3);
});

it('uses the real paste parser for formatted HTML and tables without active resources', () => {
  const current = editor();
  current.commands.selectAll();
  current.view.pasteHTML(
    '<h2>Research</h2><p><strong>Bold</strong> and <em>italic</em><a href="javascript:alert(1)">link text</a><img src="https://invalid.example/pixel"></p><script>alert(1)</script><table><tr><th>Name</th></tr><tr><td>Oak</td></tr></table>',
  );
  expect(current.getHTML()).toContain('<h2>Research</h2>');
  expect(current.getHTML()).toContain('<strong>Bold</strong>');
  expect(current.getHTML()).toContain('<em>italic</em>');
  expect(current.getHTML()).toContain('Oak');
  expect(current.view.dom.querySelectorAll('table')).toHaveLength(1);
  expect(current.view.dom.querySelector('script, img, a')).toBeNull();
  expect(current.commands.undo()).toBe(true);
  expect(current.getText()).toContain('A little room to write.');
});

it('edits the end of a 1,000-paragraph note and round-trips the supported schema', () => {
  const current = editor(true);
  expect(current.state.doc.childCount).toBe(1005);
  current.commands.setTextSelection(current.state.doc.content.size - 1);
  expect(current.commands.insertContent(' 日本語 café 😀')).toBe(true);
  expect(current.getText()).toContain('End of sample. 日本語 café 😀');
  const serialized = current.getJSON();
  const recovered = current.schema.nodeFromJSON(serialized);
  recovered.check();
  expect(recovered.eq(current.state.doc)).toBe(true);
  expect(current.commands.undo()).toBe(true);
  expect(current.getText()).not.toContain('日本語');
});

it('holds newer revisions without changing local content/selection/history and retains every displaced draft', () => {
  const current = editor();
  const session = new ProofSession(current.state.doc);
  current.on('update', () => {
    session.local = current.state.doc;
  });
  current.commands.setTextSelection({ from: 1, to: 7 });
  current.commands.insertContent('Draft');
  const selection: unknown = current.state.selection.toJSON();
  const local = current.state.doc;
  expect(session.receive({ revision: 3, document: doc('Incoming') })).toBe(
    true,
  );
  expect(session.receive({ revision: 2, document: doc('Out of order') })).toBe(
    false,
  );
  expect(session.receive({ revision: 3, document: doc('Duplicate') })).toBe(
    false,
  );
  expect(session.receive({ revision: NaN, document: doc('Invalid') })).toBe(
    false,
  );
  expect(current.state.doc.eq(local)).toBe(true);
  expect(current.state.selection.toJSON()).toEqual(selection);
  expect(current.can().undo()).toBe(true);
  session.composing = true;
  expect(session.openIncoming()).toBe(false);
  expect(session.local.eq(local)).toBe(true);
  session.composing = false;
  expect(session.openIncoming()).toBe(true);
  expect(session.copies[0]?.eq(local)).toBe(true);
  expect(session.dirty).toBe(false);
  session.local = doc('Another draft');
  session.receive({ revision: 4, document: doc('Later') });
  expect(session.openIncoming()).toBe(true);
  expect(session.copies).toHaveLength(2);
  expect(session.copies[0]?.eq(local)).toBe(true);
  expect(session.openIncoming()).toBe(false);
});

it('recognizes undo back to the baseline as clean', () => {
  const current = editor();
  const session = new ProofSession(current.state.doc);
  current.on('update', () => {
    session.local = current.state.doc;
  });
  current.commands.insertContent('Edit');
  expect(session.dirty).toBe(true);
  current.commands.undo();
  expect(session.dirty).toBe(false);
  session.receive({ revision: 2, document: doc('Clean update') });
  session.openIncoming();
  expect(session.copies).toHaveLength(0);
});

it('keeps the StrictMode editor mounted across routes and blocks replacement during synthetic composition', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const flush = async (action: () => void) => {
    await act(async () => {
      action();
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
  };
  const button = (label: string) => {
    const found = Array.from(container.querySelectorAll('button')).find(
      (candidate) => candidate.textContent === label,
    );
    if (!found) throw new Error(`Missing button ${label}`);
    return found;
  };
  const navigate = async (hash: string) => {
    await flush(() => {
      window.history.replaceState(null, '', hash);
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
  };
  try {
    await flush(() => {
      root.render(
        createElement(
          StrictMode,
          null,
          createElement(App, {
            reader: { readItem: () => Promise.resolve(null) },
          }),
        ),
      );
    });
    await navigate('#/items/editor-proof');
    const textbox = container.querySelector<HTMLElement>('[role="textbox"]');
    if (!textbox) throw new Error('Missing editor');
    await flush(() => {
      const firstParagraph = textbox.querySelector('p');
      if (!firstParagraph) throw new Error('Missing paragraph');
      firstParagraph.textContent = 'Local typing before navigation.';
      textbox.dispatchEvent(
        new InputEvent('input', { bubbles: true, inputType: 'insertText' }),
      );
    });
    expect(container.textContent).toContain('Local changes · not saved');
    const dirtyClose = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(dirtyClose);
    expect(dirtyClose.defaultPrevented).toBe(true);
    await navigate('#/');
    await navigate('#/items/editor-proof');
    expect(textbox.textContent).toContain('Local typing before navigation.');
    await flush(() => {
      textbox.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'z',
          code: 'KeyZ',
          ctrlKey: true,
          bubbles: true,
        }),
      );
    });
    expect(container.textContent).toContain('Unchanged sample');
    const cleanClose = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(cleanClose);
    expect(cleanClose.defaultPrevented).toBe(false);
    await flush(() => {
      textbox.dispatchEvent(
        new CompositionEvent('compositionstart', { bubbles: true, data: '' }),
      );
    });
    await flush(() => {
      button('Receive newer sample').click();
    });
    const original = textbox.textContent;
    await flush(() => {
      button('Open newer sample').click();
    });
    expect(textbox.textContent).toBe(original);
    expect(container.textContent).toContain(
      'Finish the current text composition',
    );
    await flush(() => {
      const firstParagraph = textbox.querySelector('p');
      if (!firstParagraph) throw new Error('Missing paragraph');
      firstParagraph.textContent = '日本語の下書き';
      textbox.dispatchEvent(
        new InputEvent('input', {
          bubbles: true,
          inputType: 'insertCompositionText',
          data: '日本語の下書き',
          isComposing: true,
        }),
      );
    });
    await flush(() => {
      textbox.dispatchEvent(
        new CompositionEvent('compositionend', {
          bubbles: true,
          data: '日本語',
        }),
      );
    });
    await navigate('#/');
    expect(container.querySelector('[role="textbox"]')).toBe(textbox);
    await navigate('#/items/editor-proof');
    expect(container.querySelector('[role="textbox"]')).toBe(textbox);
    await flush(() => {
      button('Open newer sample').click();
    });
    expect(container.querySelector('[role="textbox"]')).not.toBe(textbox);
    expect(container.querySelector('[role="textbox"]')?.textContent).toContain(
      'Incoming sample revision 2',
    );
    expect(button('Undo').disabled).toBe(true);
    expect(container.textContent).toContain('Local copy 1');
    expect(container.textContent).toContain('日本語の下書き');
    const copiesClose = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(copiesClose);
    expect(copiesClose.defaultPrevented).toBe(true);
  } finally {
    await flush(() => {
      root.unmount();
    });
    container.remove();
  }
});
