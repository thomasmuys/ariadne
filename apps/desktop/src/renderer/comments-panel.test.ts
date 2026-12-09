// @vitest-environment happy-dom
import type { CommentThread } from '@ariadne/contracts';
import { commentRange, createPageEditor, type Editor } from '@ariadne/editor';
import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { createCommentsPanel } from './comments-panel.ts';

const PAGE = '33333333-3333-4333-8333-333333333333';
const OTHER = '44444444-4444-4444-8444-444444444444';
const T1 = '00000000-0000-4000-8000-000000000001';

const editors: Editor[] = [];
afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

const flush = () => new Promise((r) => setTimeout(r, 0));

/** A fake host that keeps threads, answering each call when asked. */
function setup() {
  document.body.innerHTML =
    '<div id="editor"></div><aside id="comments" hidden></aside>';
  const editor = createPageEditor({
    element: document.querySelector<HTMLElement>('#editor')!,
    doc: new Y.Doc(),
  });
  editors.push(editor);
  editor.commands.setContent('<p>Enemies spawn in waves</p>');
  let threads: CommentThread[] = [];
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  /** Answers held back until `release`, to test answers out of order. */
  const held: (() => void)[] = [];
  let hold = false;
  const answer = <T>(value: () => T): Promise<T> =>
    hold
      ? new Promise((resolve) => held.push(() => resolve(value())))
      : Promise.resolve(value());
  const now = () => new Date().toISOString();
  let fail = false;
  const api = {
    call: (method: string, params: Record<string, unknown>) => {
      calls.push({ method, params });
      if (fail) {
        fail = false;
        return Promise.reject(new Error('refused'));
      }
      const find = (id: unknown) => threads.find((t) => t.id === id)!;
      switch (method) {
        case 'comments.list': {
          const snapshot = structuredClone(threads);
          return answer(() => snapshot);
        }
        case 'comments.create': {
          const thread: CommentThread = {
            id: params.id as string,
            pageId: params.pageId as string,
            quote: params.quote as string,
            resolvedAt: null,
            comments: [
              {
                id: params.id as string,
                author: 'user',
                body: params.body as string,
                createdAt: now(),
              },
            ],
          };
          threads = [...threads, thread];
          return answer(() => structuredClone(thread));
        }
        case 'comments.reply': {
          const thread = find(params.threadId);
          thread.comments.push({
            id: crypto.randomUUID(),
            author: 'user',
            body: params.body as string,
            createdAt: now(),
          });
          thread.resolvedAt = null;
          return answer(() => structuredClone(thread));
        }
        case 'comments.resolve': {
          const thread = find(params.threadId);
          thread.resolvedAt = params.resolved ? now() : null;
          return answer(() => structuredClone(thread));
        }
      }
      throw new Error(`unexpected ${method}`);
    },
  };
  const errors: unknown[] = [];
  const states: { visible: boolean; open: number }[] = [];
  const root = document.querySelector<HTMLElement>('#comments')!;
  const panel = createCommentsPanel({
    root,
    api: api as never,
    editor: () => editor,
    onChange: (state) => states.push(state),
    onError: (error) => errors.push(error),
    newId: () => T1,
  });
  const select = (word: string) => {
    const start = editor.state.doc.textContent.indexOf(word) + 1;
    editor.commands.setTextSelection({ from: start, to: start + word.length });
  };
  const q = <T extends Element>(s: string) => root.querySelector<T>(s)!;
  const type = (field: HTMLTextAreaElement, text: string) => {
    field.value = text;
    field.dispatchEvent(new Event('input'));
  };
  return {
    editor,
    panel,
    root,
    calls,
    errors,
    states,
    select,
    q,
    type,
    hold: (on: boolean) => (hold = on),
    failNext: () => (fail = true),
    release: () => held.splice(0).forEach((run) => run()),
    threads: () => threads,
  };
}

describe('comments panel', () => {
  it('comments on the selection, replies and resolves', async () => {
    const t = setup();
    t.panel.setPage(PAGE);
    await flush();
    t.select('spawn');
    expect(t.panel.startComment()).toBe(true);
    expect(t.root.hidden).toBe(false);
    expect(t.q('.comment-composer blockquote').textContent).toBe('spawn');
    expect(document.activeElement).toBe(t.q('.comment-composer textarea'));

    t.type(t.q('.comment-composer textarea'), 'Agent: how many waves?');
    t.q<HTMLFormElement>('.comment-composer').requestSubmit();
    await flush();
    expect(t.calls.at(-1)).toMatchObject({
      method: 'comments.create',
      params: { pageId: PAGE, id: T1, quote: 'spawn' },
    });
    const range = commentRange(t.editor, T1)!;
    expect(t.editor.state.doc.textBetween(range.from, range.to)).toBe('spawn');
    expect(t.q('.comment-thread p').textContent).toBe('Agent: how many waves?');
    expect(document.querySelector('#editor .comment-passage')).not.toBeNull();
    expect(t.states.at(-1)).toEqual({ visible: true, open: 1 });

    t.type(t.q('.comment-thread textarea'), 'Three.');
    t.q<HTMLButtonElement>('.comment-thread .comment-actions button').click();
    await flush();
    expect(
      [...t.root.querySelectorAll('.comments p')].map((p) => p.textContent),
    ).toEqual(['Agent: how many waves?', 'Three.']);
    expect(t.q<HTMLTextAreaElement>('.comment-thread textarea').value).toBe('');

    const resolve = [
      ...t.root.querySelectorAll<HTMLButtonElement>('.comment-thread button'),
    ].find((b) => b.textContent === 'Resolve')!;
    resolve.click();
    await flush();
    expect(t.root.querySelector('.comment-threads')).toBeNull();
    expect(t.q('.comments-resolved-toggle').textContent).toBe('Resolved (1)');
    expect(document.querySelector('#editor .comment-passage')).toBeNull();
    expect(t.states.at(-1)).toEqual({ visible: true, open: 0 });
  });

  it('keeps a reply being typed when the host sends news', async () => {
    const t = setup();
    t.panel.setPage(PAGE);
    await flush();
    t.select('waves');
    t.panel.startComment();
    t.type(t.q('.comment-composer textarea'), 'Hi');
    t.q<HTMLFormElement>('.comment-composer').requestSubmit();
    await flush();
    const field = t.q<HTMLTextAreaElement>('.comment-thread textarea');
    field.focus();
    t.type(field, 'Half a rep');
    // Someone else replied.
    t.threads()[0]!.comments.push({
      id: crypto.randomUUID(),
      author: 'agent',
      body: 'Done.',
      createdAt: new Date().toISOString(),
    });
    t.panel.refresh(PAGE);
    await flush();
    // Not redrawn under the user: same field, same text, still focused.
    expect(t.q('.comment-thread textarea')).toBe(field);
    expect(document.activeElement).toBe(field);
    field.blur();
    await flush();
    expect(t.root.textContent).toContain('Done.');
    expect(t.q<HTMLTextAreaElement>('.comment-thread textarea').value).toBe(
      'Half a rep',
    );
  });

  it('drops an older list that lands after a newer write', async () => {
    const t = setup();
    t.panel.setPage(PAGE);
    await flush();
    t.select('waves');
    t.panel.startComment();
    t.type(t.q('.comment-composer textarea'), 'First');
    t.q<HTMLFormElement>('.comment-composer').requestSubmit();
    await flush();
    t.hold(true);
    t.panel.refresh(PAGE); // A list from before the reply…
    t.type(t.q('.comment-thread textarea'), 'Second');
    t.q<HTMLButtonElement>('.comment-thread .comment-actions button').click();
    t.release(); // …answers first, with the list before the reply.
    await flush();
    t.release();
    await flush();
    t.release();
    await flush();
    expect(t.root.textContent).toContain('Second');
  });

  it('forgets the last page and its draft when another opens', async () => {
    const t = setup();
    t.panel.setPage(PAGE);
    await flush();
    t.select('spawn');
    t.panel.startComment();
    t.hold(true);
    t.panel.setPage(OTHER);
    t.release();
    await flush();
    expect(t.root.querySelector('.comment-composer')).toBeNull();
    expect(t.calls.at(-1)).toMatchObject({
      method: 'comments.list',
      params: { pageId: OTHER },
    });
  });

  it('cancels with Escape and leaves no mark', async () => {
    const t = setup();
    t.panel.setPage(PAGE);
    await flush();
    t.select('spawn');
    t.panel.startComment();
    t.q('.comment-composer textarea').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    expect(t.root.querySelector('.comment-composer')).toBeNull();
    expect(commentRange(t.editor, T1)).toBeUndefined();
    expect(t.calls.some((c) => c.method === 'comments.create')).toBe(false);
  });

  it('announces comments from elsewhere and shows a passage from the keyboard', async () => {
    const t = setup();
    t.panel.setPage(PAGE);
    await flush();
    t.select('waves');
    t.panel.startComment();
    t.type(t.q('.comment-composer textarea'), 'Hi');
    t.q<HTMLFormElement>('.comment-composer').requestSubmit();
    await flush();
    t.threads()[0]!.comments.push({
      id: crypto.randomUUID(),
      author: 'agent',
      body: 'Answered.',
      createdAt: new Date().toISOString(),
    });
    t.panel.refresh(PAGE);
    await flush();
    expect(t.q('[role="status"]').textContent).toBe(
      'New comment from Agent: Answered.',
    );
    t.editor.commands.setTextSelection(1);
    t.q<HTMLButtonElement>('.comment-show').click();
    expect(t.editor.state.selection.from).toBe(
      commentRange(t.editor, T1)!.from,
    );
  });

  it('removes the mark when a comment the host refused is cancelled', async () => {
    const t = setup();
    t.panel.setPage(PAGE);
    await flush();
    t.select('spawn');
    t.panel.startComment();
    t.type(t.q('.comment-composer textarea'), 'Hi');
    t.failNext();
    t.q<HTMLFormElement>('.comment-composer').requestSubmit();
    await flush();
    expect(t.errors).toHaveLength(1);
    expect(commentRange(t.editor, T1)).toBeDefined();
    t.q<HTMLButtonElement>('.comment-composer button[type="button"]').click();
    expect(commentRange(t.editor, T1)).toBeUndefined();
  });

  it('keeps a written comment when the panel is hidden', async () => {
    const t = setup();
    t.panel.setPage(PAGE);
    await flush();
    t.select('spawn');
    t.panel.startComment();
    t.type(t.q('.comment-composer textarea'), 'Half written');
    t.panel.hide();
    t.panel.show();
    expect(t.q<HTMLTextAreaElement>('.comment-composer textarea').value).toBe(
      'Half written',
    );
  });
});
