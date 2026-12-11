// @vitest-environment happy-dom
import type { HostEvent } from '@ariadne/contracts';
import {
  createPageEditor,
  fromBase64,
  toBase64,
  type Editor,
} from '@ariadne/editor';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { createAskAi, type AskAi } from './ask-ai.ts';

const editors: Editor[] = [];
let calls: { method: string; params: Record<string, unknown> }[];
let hear: (event: HostEvent) => void;
let hostState: (state: { status: string }) => void;
let refuse: string | undefined;
let storage: Map<string, string>;
let askAi: AskAi;

beforeEach(() => {
  calls = [];
  refuse = undefined;
  storage = new Map();
  askAi = createAskAi({
    api: {
      call: ((method: string, params: Record<string, unknown>) => {
        calls.push({ method, params });
        if (refuse) return Promise.reject(new Error(`bad_request: ${refuse}`));
        return Promise.resolve({ id: params['id'] });
      }) as never,
      onHostEvent: (listener) => {
        hear = listener;
        return () => {};
      },
      onHostState: (listener) => {
        hostState = listener as never;
        return () => {};
      },
    },
    modelFor: () => ({
      ai: { provider: 'local', model: 'qwen3:8b' },
      projectId: 'p1',
    }),
    storage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => void storage.set(key, value),
    },
  });
});

afterEach(() => {
  askAi.close();
  for (const editor of editors.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

function setup(html: string) {
  const element = document.createElement('div');
  document.body.append(element);
  const editor = createPageEditor({ element, doc: new Y.Doc() });
  editor.commands.setContent(html);
  editors.push(editor);
  return editor;
}

const html = (editor: Editor) => editor.getHTML().replace(/(?:<p><\/p>)+$/, '');

function select(editor: Editor, text: string): void {
  let found: { from: number; to: number } | undefined;
  editor.state.doc.descendants((node, pos) => {
    const at = node.isText ? (node.text?.indexOf(text) ?? -1) : -1;
    if (!found && at >= 0)
      found = { from: pos + at, to: pos + at + text.length };
  });
  editor.view.focus();
  editor.commands.setTextSelection(found!);
}

/** `markup` as page content, as the host sends a suggestion. */
function content(markup: string): string {
  const doc = new Y.Doc();
  const editor = createPageEditor({
    element: document.createElement('div'),
    doc,
  });
  editor.commands.setContent(markup);
  const update = Y.encodeStateAsUpdate(doc);
  editor.destroy();
  return toBase64(update);
}

const menu = () => document.querySelector<HTMLElement>('.ask-ai-menu')!;
const panel = () => document.querySelector<HTMLElement>('.ask-ai-panel')!;
const field = () => menu().querySelector<HTMLInputElement>('input')!;
const named = (name: string) =>
  [...panel().querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => button.textContent === name,
  )!;
const started = () => calls.filter((call) => call.method === 'rewrite.start');
const lastId = () => started().at(-1)!.params['id'] as string;

function press(target: Element, key: string) {
  target.dispatchEvent(
    new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
  );
}

function event(
  name: 'rewrite.progress',
  data: { id: string; content: string },
): HostEvent;
function event(
  name: 'rewrite.done',
  data: { id: string; content: string | null; error: string | null },
): HostEvent;
function event(name: string, data: unknown): HostEvent {
  return { type: 'event', event: name, data } as HostEvent;
}

describe('Ask AI', () => {
  it('rewrites the selection: menu, streaming suggestion, then Replace', async () => {
    const editor = setup('<p>Intro.</p><p>Teh cat sat.</p>');
    select(editor, 'Teh cat');
    askAi.open(editor);
    expect(menu().hidden).toBe(false);
    expect(document.activeElement).toBe(field());
    expect(document.querySelector('.rewrite-target')?.textContent).toBe(
      'Teh cat',
    );
    press(field(), 'Enter');
    expect(menu().hidden).toBe(true);
    const [call] = started();
    expect(call?.params).toMatchObject({
      ask: { action: 'improve' },
      ai: { provider: 'local', model: 'qwen3:8b' },
      projectId: 'p1',
      before: 'Intro.\n',
      after: ' sat.',
    });
    const sent = new Y.Doc();
    Y.applyUpdate(sent, fromBase64(call!.params['selection'] as string));
    expect(sent.getXmlFragment('content').toString()).toBe(
      '<paragraph>Teh cat</paragraph>',
    );
    expect(panel().textContent).toContain('Writing: Improve writing');
    expect(document.activeElement).toBe(named('Stop'));

    hear(
      event('rewrite.progress', {
        id: lastId(),
        content: content('<p>The</p>'),
      }),
    );
    expect(panel().querySelector('.ask-ai-preview')?.textContent).toBe('The');
    hear(
      event('rewrite.progress', {
        id: 'someone-else',
        content: content('<p>No</p>'),
      }),
    );
    expect(panel().querySelector('.ask-ai-preview')?.textContent).toBe('The');
    hear(
      event('rewrite.done', {
        id: lastId(),
        content: content('<p>The <strong>cat</strong></p>'),
        error: null,
      }),
    );
    expect(named('Stop').hidden).toBe(true);
    // Focus moves on from Stop, which is gone.
    expect(document.activeElement).toBe(named('Replace'));
    expect(html(editor)).toBe('<p>Intro.</p><p>Teh cat sat.</p>');
    named('Replace').click();
    expect(html(editor)).toBe(
      '<p>Intro.</p><p>The <strong>cat</strong> sat.</p>',
    );
    expect(panel().hidden).toBe(true);
    expect(document.querySelector('.rewrite-target')).toBeNull();
    editor.commands.undo();
    expect(html(editor)).toBe('<p>Intro.</p><p>Teh cat sat.</p>');
  });

  it('opens tones and languages, and remembers the language', () => {
    const editor = setup('<p>Hello there</p>');
    select(editor, 'Hello');
    askAi.open(editor);
    field().value = 'transl';
    field().dispatchEvent(new Event('input'));
    press(field(), 'Enter');
    expect(field().placeholder).toBe('Type or pick a language');
    field().value = 'Dutch';
    field().dispatchEvent(new Event('input'));
    press(field(), 'Enter');
    expect(started()[0]?.params['ask']).toEqual({
      action: 'translate',
      language: 'Dutch',
    });
    expect(storage.get('ariadne:ask-ai-language')).toBe('Dutch');
  });

  it('runs an instruction of your own, and changes the suggestion as asked', () => {
    const editor = setup('<p>Hello there</p>');
    select(editor, 'Hello there');
    askAi.open(editor);
    field().value = 'make it a question';
    field().dispatchEvent(new Event('input'));
    press(field(), 'Enter');
    expect(started()[0]?.params['ask']).toEqual({
      action: 'custom',
      instruction: 'make it a question',
    });
    const suggestion = content('<p>Hello there?</p>');
    hear(
      event('rewrite.done', { id: lastId(), content: suggestion, error: null }),
    );
    const refine = panel().querySelector<HTMLInputElement>(
      '.ask-ai-refine input',
    )!;
    refine.value = 'warmer';
    panel().querySelector('form')!.requestSubmit();
    expect(started()[1]?.params).toMatchObject({
      ask: { action: 'custom', instruction: 'warmer' },
      draft: suggestion,
    });
    // Try again asks the same again, on the same suggestion.
    hear(
      event('rewrite.done', { id: lastId(), content: suggestion, error: null }),
    );
    named('Try again').click();
    expect(started()[2]?.params).toMatchObject({
      ask: { action: 'custom', instruction: 'warmer' },
      draft: suggestion,
    });
  });

  it('keeps what came before Stop, and inserts it below', () => {
    const editor = setup('<p>Teh cat sat.</p>');
    select(editor, 'Teh cat');
    askAi.open(editor);
    press(field(), 'Enter');
    hear(
      event('rewrite.progress', {
        id: lastId(),
        content: content('<p>The c</p>'),
      }),
    );
    named('Stop').click();
    expect(calls.at(-1)).toEqual({
      method: 'rewrite.stop',
      params: { id: lastId() },
    });
    hear(event('rewrite.done', { id: lastId(), content: null, error: null }));
    named('Insert below').click();
    expect(html(editor)).toBe('<p>Teh cat sat.</p><p>The c</p>');
  });

  it('says why there is no suggestion', () => {
    const editor = setup('<p>Teh cat</p>');
    select(editor, 'Teh');
    askAi.open(editor);
    refuse = 'Claude Code is not signed in.';
    press(field(), 'Enter');
    return vi.waitFor(() => {
      expect(panel().querySelector('[role="alert"]')?.textContent).toBe(
        'Claude Code is not signed in.',
      );
      expect(named('Replace').hidden).toBe(true);
      expect(named('Try again').hidden).toBe(false);
    });
  });

  it('says so when the model fails or the host goes away', () => {
    const editor = setup('<p>Teh cat</p>');
    select(editor, 'Teh');
    askAi.open(editor);
    press(field(), 'Enter');
    hear(
      event('rewrite.done', {
        id: lastId(),
        content: null,
        error: 'Ollama is not running.',
      }),
    );
    expect(panel().textContent).toContain('Ollama is not running.');
    named('Try again').click();
    hostState({ status: 'reconnecting' });
    expect(panel().textContent).toContain('Lost the connection to Ariadne.');
  });

  it('discards with Esc: stops, and selects the text again', async () => {
    const editor = setup('<p>Teh cat sat</p>');
    select(editor, 'cat');
    askAi.open(editor);
    press(field(), 'Enter');
    press(named('Stop'), 'Escape');
    expect(calls.at(-1)?.method).toBe('rewrite.stop');
    expect(panel().hidden).toBe(true);
    expect(document.querySelector('.rewrite-target')).toBeNull();
    const { from, to } = editor.state.selection;
    expect(editor.state.doc.textBetween(from, to)).toBe('cat');
    await vi.waitFor(() => expect(editor.isFocused).toBe(true));
    expect(html(editor)).toBe('<p>Teh cat sat</p>');
  });

  it('closes when the page closes, stopping the request', () => {
    const editor = setup('<p>Teh cat sat</p>');
    select(editor, 'cat');
    askAi.open(editor);
    press(field(), 'Enter');
    const id = lastId();
    editor.destroy();
    expect(calls.at(-1)).toEqual({ method: 'rewrite.stop', params: { id } });
    expect(panel().hidden).toBe(true);
    hear(
      event('rewrite.done', { id, content: content('<p>x</p>'), error: null }),
    );
    expect(panel().hidden).toBe(true);
  });

  it('closes the menu on Escape, leaving the text as it was', () => {
    const editor = setup('<p>Teh cat sat</p>');
    select(editor, 'cat');
    askAi.open(editor);
    press(field(), 'Escape');
    expect(menu().hidden).toBe(true);
    expect(started()).toEqual([]);
    expect(document.querySelector('.rewrite-target')).toBeNull();
  });

  it('offers Insert below when the text went before Replace', () => {
    const editor = setup('<p>Teh cat sat.</p><p>End</p>');
    select(editor, 'Teh cat sat.');
    askAi.open(editor);
    press(field(), 'Enter');
    hear(
      event('rewrite.done', {
        id: lastId(),
        content: content('<p>The cat sat.</p>'),
        error: null,
      }),
    );
    // The user deletes the marked text while the suggestion waits.
    editor.commands.setTextSelection({ from: 1, to: 13 });
    editor.commands.deleteSelection();
    named('Replace').click();
    expect(named('Replace').hidden).toBe(true);
    expect(named('Insert below').hidden).toBe(false);
    expect(panel().querySelector('[role="alert"]')?.textContent).toContain(
      'Insert the suggestion below',
    );
    named('Insert below').click();
    expect(panel().hidden).toBe(true);
    expect(editor.getText()).toContain('The cat sat.');
  });

  it('closes on Esc in the text too', () => {
    const editor = setup('<p>Teh cat sat</p>');
    select(editor, 'cat');
    askAi.open(editor);
    press(field(), 'Enter');
    press(editor.view.dom, 'Escape');
    expect(calls.at(-1)?.method).toBe('rewrite.stop');
    expect(panel().hidden).toBe(true);
  });
});
