// @vitest-environment happy-dom
import type {
  HostEvent,
  TaskActivityEntry,
  TaskActor,
} from '@ariadne/contracts';
import { PAGE_CONTENT_FIELD } from '@ariadne/contracts';
import { fromBase64, toBase64 } from '@ariadne/editor';
import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import type { MountEditor } from '../tasks/task-descriptions.ts';
import { activityTime, entryText } from './activity-text.ts';
import { touches, withEntry, withLatest } from './entries.ts';
import { createTaskActivity } from './task-activity.ts';

const TASK = '00000000-0000-4000-8000-0000000000a1';
const OTHER = '00000000-0000-4000-8000-0000000000a2';
const RUN = '00000000-0000-4000-8000-0000000000f1';
const NOW = new Date(2026, 11, 10, 15, 0);
const YOU: TaskActor = { kind: 'user' };

let ids = 0;
function entry(fields: Partial<TaskActivityEntry> = {}): TaskActivityEntry {
  ids += 1;
  return {
    id: ids,
    taskId: TASK,
    at: new Date(2026, 11, 10, 14, 0).toISOString(),
    actor: YOU,
    kind: 'changed',
    changes: [{ field: 'priority', from: 'none', to: 'high' }],
    repeatOf: null,
    ...fields,
  };
}

describe('entryText', () => {
  it('says a short change in one sentence', () => {
    expect(
      entryText(
        entry({
          changes: [
            { field: 'status', from: 'todo', to: 'doing' },
            { field: 'dueDate', from: null, to: '2026-12-24' },
          ],
        }),
        NOW,
      ),
    ).toMatchObject({
      actor: 'You',
      runId: null,
      summary: expect.stringMatching(
        /^moved it from To do to Doing and set the due date to (24 Dec|Dec 24)$/,
      ),
      details: [],
    });
  });

  it('lists the changes of a bigger one, and names an agent’s run', () => {
    const text = entryText(
      entry({
        kind: 'created',
        actor: { kind: 'agent', name: 'Claude Code', runId: RUN },
        changes: [
          { field: 'priority', from: 'none', to: 'urgent' },
          {
            field: 'labels',
            added: [{ id: 'l1', name: 'Bug' }],
            removed: [],
          },
        ],
      }),
      NOW,
    );
    expect(text).toEqual({
      actor: 'Claude Code',
      runId: RUN,
      summary: 'created the task',
      details: ['set the priority to Urgent', 'added the label Bug'],
    });
  });

  it('counts the changes when there is no headline', () => {
    const changes = [
      { field: 'kind', from: 'task', to: 'epic' },
      { field: 'priority', from: 'none', to: 'low' },
      { field: 'title', from: 'A', to: 'B' },
    ] as const;
    expect(
      entryText(
        entry({ changes: [...changes], actor: { kind: 'assistant' } }),
        NOW,
      ).summary,
    ).toBe('made 3 changes');
  });
});

describe('activityTime', () => {
  it('reads like a feed: just now, minutes, today, yesterday, then the date', () => {
    const at = (minutesAgo: number) =>
      new Date(NOW.getTime() - minutesAgo * 60_000).toISOString();
    expect(activityTime(at(0), NOW)).toBe('Just now');
    expect(activityTime(at(5), NOW)).toBe('5 min ago');
    expect(activityTime(at(120), NOW)).toMatch(/^(13.00|01.00 PM)$/);
    expect(activityTime(at(24 * 60), NOW)).toMatch(
      /^Yesterday (15.00|03.00 PM)$/,
    );
    expect(activityTime(at(5 * 24 * 60), NOW)).toMatch(/5 Dec|Dec 5/);
  });
});

describe('withLatest', () => {
  it('keeps the older entries loaded below the latest page', () => {
    const [a, b, c, d] = [entry(), entry(), entry(), entry()];
    const shown = { entries: [c, b, a], more: false };
    const joined = { ...c, changes: [] };
    expect(withLatest(shown, { entries: [d, joined], more: true })).toEqual({
      entries: [d, joined, b, a],
      more: false,
    });
    // All of it fits the page: the page is all there is.
    expect(withLatest(shown, { entries: [d, c], more: false })).toEqual({
      entries: [d, c],
      more: false,
    });
  });
});

describe('touches', () => {
  const task = (id: string, blockedBy: string[] = []) =>
    ({ id, blockedBy }) as never;
  const rows = (changed: never[], removed: string[] = []) => ({
    rows: { changed, removed },
    trash: false,
  });

  it('reloads for the task itself, and learns what blocks it', () => {
    const result = touches(rows([task(TASK, [OTHER])]), TASK, new Set());
    expect(result.reload).toBe(true);
    expect([...result.linked]).toEqual([OTHER]);
  });

  it('reloads for a task linked either way, or one that let go', () => {
    expect(touches(rows([task(OTHER, [TASK])]), TASK, new Set()).reload).toBe(
      true,
    );
    expect(touches(rows([task(OTHER)]), TASK, new Set([OTHER])).reload).toBe(
      true,
    );
    expect(touches(rows([], [OTHER]), TASK, new Set([OTHER])).reload).toBe(
      true,
    );
  });

  it('leaves unrelated changes alone, but not the trash or a full reload', () => {
    expect(touches(rows([task(OTHER)]), TASK, new Set()).reload).toBe(false);
    expect(
      touches({ ...rows([task(OTHER)]), trash: true }, TASK, new Set()).reload,
    ).toBe(true);
    expect(touches({ trash: false }, TASK, new Set()).reload).toBe(true);
  });
});

/** A comment's words, as the editor would send them. */
function words(text: string): string {
  const doc = new Y.Doc();
  const paragraph = new Y.XmlElement('paragraph');
  paragraph.insert(0, [new Y.XmlText(text)]);
  doc.getXmlFragment(PAGE_CONTENT_FIELD).insert(0, [paragraph]);
  return toBase64(Y.encodeStateAsUpdate(doc));
}

/** What a comment's editor holds, as plain text. */
const textOf = (doc: Y.Doc) =>
  doc
    .getXmlFragment(PAGE_CONTENT_FIELD)
    .toArray()
    .map((block) => (block as Y.XmlElement).toArray().join(''))
    .join('\n');

/** What a comment's words say, as plain text. */
function said(state: string): string {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, fromBase64(state));
  return textOf(doc);
}

/** The words of the last call to `method`, as plain text. */
function sent(call: ReturnType<typeof vi.fn>, method: string): string {
  const last = call.mock.calls.filter(([name]) => name === method).at(-1) as
    [string, { state: string }] | undefined;
  return last ? said(last[1].state) : '';
}

let comments = 0;
/** A comment entry, written by `actor`. */
function commented(text: string, actor: TaskActor = YOU): TaskActivityEntry {
  comments += 1;
  return entry({
    kind: 'commented',
    actor,
    changes: [],
    comment: {
      id: `00000000-0000-4000-8000-${String(comments).padStart(12, '0')}`,
      state: words(text),
      editedAt: null,
      deletedAt: null,
    },
  });
}

/** Comment writes as the host answers them, made to `log`. */
function commentWrite(
  log: TaskActivityEntry[],
  method: string,
  params: { taskId?: string; id?: string; state?: string },
): TaskActivityEntry {
  if (method === 'tasks.comments.add') {
    const made = commented('');
    const added = {
      ...made,
      taskId: params.taskId ?? TASK,
      comment: { ...made.comment!, state: params.state ?? '' },
    };
    log.push(added);
    return added;
  }
  const at = log.findIndex((e) => e.comment?.id === params.id);
  const was = log[at]!;
  const comment = was.comment!;
  const changed: Record<string, Partial<typeof comment>> = {
    'tasks.comments.edit': {
      state: params.state ?? '',
      editedAt: NOW.toISOString(),
    },
    'tasks.comments.delete': { state: '', deletedAt: NOW.toISOString() },
    'tasks.comments.restore': { state: params.state ?? '', deletedAt: null },
  };
  log[at] = { ...was, comment: { ...comment, ...changed[method] } };
  return log[at];
}

/** A host that serves `log` newest first, 2 at a time, and tells listeners. */
function fakeHost(log: TaskActivityEntry[]) {
  const listeners = new Set<(event: HostEvent) => void>();
  let failing = false;
  const api = {
    call: vi.fn(
      (
        method: string,
        {
          taskId,
          before,
          ...rest
        }: { taskId: string; before?: number; id?: string; state?: string },
      ) => {
        if (failing) return Promise.reject(new Error('Host gone'));
        if (method.startsWith('tasks.comments.'))
          return Promise.resolve(
            commentWrite(log, method, { taskId, ...rest }),
          );
        const older = log
          .filter(
            (e) =>
              e.taskId === taskId && (before === undefined || e.id < before),
          )
          .sort((a, b) => b.id - a.id);
        return Promise.resolve({
          entries: older.slice(0, 2),
          more: older.length > 2,
        });
      },
    ),
    onHostEvent: (listener: (event: HostEvent) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const changed = () => {
    for (const listener of listeners)
      listener({
        type: 'event',
        event: 'tasks.changed',
        data: { version: 1, trash: false },
      });
  };
  return {
    api,
    changed,
    fail: (on: boolean) => {
      failing = on;
    },
  };
}

/**
 * Editors that show their text, and take typing through their documents;
 * each one mounted is kept, the newest last.
 */
function fakeEditors() {
  const mounted: { doc: Y.Doc; label: string; editable: boolean }[] = [];
  const mountEditor: MountEditor = (element, doc, label, role) => {
    const box = document.createElement('div');
    box.className = 'fake-editor';
    box.tabIndex = 0;
    box.setAttribute('aria-label', label);
    const editable = role?.comment?.editable ?? true;
    box.contentEditable = String(editable);
    const draw = () => (box.textContent = textOf(doc));
    draw();
    doc.on('update', draw);
    element.replaceChildren(box);
    const record = { doc, label, editable };
    mounted.push(record);
    return {
      destroy: () => {
        doc.off('update', draw);
        box.remove();
        mounted.splice(mounted.indexOf(record), 1);
      },
      focus: () => box.focus(),
      applyAiUpdate: () => {},
    };
  };
  /** Types `text` into editor `label`, in place of what it held. */
  const type = (label: string, text: string) => {
    const { doc } = mounted.find((m) => m.label === label)!;
    const fragment = doc.getXmlFragment(PAGE_CONTENT_FIELD);
    doc.transact(() => {
      fragment.delete(0, fragment.length);
      Y.applyUpdate(doc, fromBase64(words(text)));
    });
  };
  const held = (label: string) =>
    textOf(mounted.find((m) => m.label === label)!.doc);
  return { mountEditor, mounted, type, held };
}

function setup(log: TaskActivityEntry[]) {
  const host = fakeHost(log);
  const opened: string[] = [];
  const editors = fakeEditors();
  const notify = vi.fn();
  const onError = vi.fn();
  const stored = new Map<string, string>();
  const storage = {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  };
  const activity = createTaskActivity({
    api: host.api as never,
    mountEditor: editors.mountEditor,
    openRun: (id) => opened.push(id),
    notify,
    onError,
    storage,
    now: () => NOW,
  });
  document.body.replaceChildren(activity.element);
  const lines = () =>
    [...activity.element.querySelectorAll('.task-activity-line')].map((line) =>
      [...line.childNodes]
        .filter((node) => node.nodeName !== 'TIME')
        .map((node) => node.textContent)
        .join('')
        .trim(),
    );
  const button = (name: string) =>
    [...activity.element.querySelectorAll('button')].find(
      (b) => b.textContent === name && !b.hidden,
    );
  const status = () =>
    activity.element.querySelector('.task-activity-status')?.textContent;
  const flush = async () => {
    for (let i = 0; i < 3; i += 1)
      await new Promise((resolve) => setTimeout(resolve, 0));
  };
  const bodies = () =>
    [...activity.element.querySelectorAll('.task-comment-body')]
      .filter((body) => !(body as HTMLElement).hidden)
      .map((body) => body.textContent);
  return {
    activity,
    host,
    opened,
    lines,
    button,
    status,
    flush,
    editors,
    notify,
    onError,
    stored,
    bodies,
  };
}

describe('createTaskActivity', () => {
  it('filters by actor from the keyboard across pages, updates and task switches in one window', async () => {
    const agent: TaskActor = { kind: 'agent', name: 'Codex', runId: RUN };
    const log = [
      commented('Ready', agent),
      entry({ actor: { kind: 'assistant' } }),
      entry(),
      entry({ taskId: OTHER }),
    ];
    const t = setup(log);
    await t.activity.show(TASK);
    const filter =
      t.activity.element.querySelector<HTMLButtonElement>('[role="combobox"]')!;
    const pick = (...keys: string[]) => {
      filter.focus();
      for (const key of ['Enter', ...keys, 'Enter'])
        filter.dispatchEvent(
          new KeyboardEvent('keydown', { key, bubbles: true }),
        );
      expect(document.activeElement).toBe(filter);
    };
    expect(filter.textContent).toBe('Everyone');
    expect(t.lines()).toHaveLength(2);
    pick('ArrowDown');
    expect(t.lines()).toEqual([expect.stringMatching(/^You /)]);
    pick('ArrowDown');
    expect(t.lines()).toEqual([expect.stringMatching(/^The assistant /)]);
    pick('ArrowDown');
    expect(t.lines()).toEqual([]);
    expect(t.status()).toContain('loaded so far');
    t.button('Show older activity')!.click();
    await t.flush();
    expect(t.bodies()).toEqual(['Ready']);
    log.push(entry({ actor: agent }));
    t.host.changed();
    await t.flush();
    expect(t.lines()).toHaveLength(2);
    pick('Home');
    expect(t.lines()).toHaveLength(4);
    pick('End');
    await t.activity.show(undefined);
    await t.activity.show(OTHER);
    expect(filter.textContent).toBe('Agents');
    expect(t.lines()).toEqual([]);
    expect(t.status()).toContain('Choose Everyone');
    const otherWindow = setup(log);
    await otherWindow.activity.show(OTHER);
    expect(otherWindow.lines()).toHaveLength(1);
  });

  it('keeps an unfinished edit when the filter temporarily hides it', async () => {
    const t = setup([commented('Before')]);
    await t.activity.show(TASK);
    t.button('Edit')!.click();
    t.editors.type('Edit your comment', 'In progress');
    const filter =
      t.activity.element.querySelector<HTMLButtonElement>('[role="combobox"]')!;
    for (const value of ['assistant', 'everyone']) {
      filter.value = value;
      filter.dispatchEvent(new Event('change'));
    }
    expect(t.editors.held('Edit your comment')).toBe('In progress');
    expect(t.button('Save')).toBeDefined();
  });

  it('shows the latest entries, newest first, and older ones on request', async () => {
    const log = [
      entry({ kind: 'created', changes: [] }),
      entry({ changes: [{ field: 'title', from: 'A', to: 'B' }] }),
      entry({ changes: [{ field: 'status', from: 'todo', to: 'doing' }] }),
    ];
    const { activity, lines, button } = setup(log);
    await activity.show(TASK, 'T-1');
    expect(lines()).toEqual([
      'You moved it from To do to Doing',
      'You renamed it from “A” to “B”',
    ]);
    expect(
      activity.element.querySelector('ol')?.getAttribute('aria-label'),
    ).toBe('Activity of T-1');
    button('Show older activity')?.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(lines()).toHaveLength(3);
    expect(lines()[2]).toBe('You created the task');
    expect(button('Show older activity')).toBeUndefined();
  });

  it('links an agent run’s name to the run', async () => {
    const { activity, opened, button } = setup([
      entry({ actor: { kind: 'agent', name: 'Codex', runId: RUN } }),
    ]);
    await activity.show(TASK, 'T-1');
    button('Codex')?.click();
    expect(opened).toEqual([RUN]);
  });

  it('follows changes from elsewhere, keeping focus on Show older', async () => {
    const log = [entry(), entry(), entry()];
    const { activity, host, lines, button, flush } = setup(log);
    await activity.show(TASK, 'T-1');
    button('Show older activity')?.focus();
    log.push(
      entry({
        actor: { kind: 'assistant' },
        changes: [{ field: 'kind', from: 'task', to: 'epic' }],
      }),
    );
    host.changed();
    await flush();
    expect(lines()[0]).toBe('The assistant made it an epic');
    expect(document.activeElement?.textContent).toBe('Show older activity');
  });

  it('moves focus to the list when Show older goes away', async () => {
    const { activity, button, flush } = setup([entry(), entry(), entry()]);
    await activity.show(TASK, 'T-1');
    const older = button('Show older activity');
    older?.focus();
    older?.click();
    await flush();
    expect(button('Show older activity')).toBeUndefined();
    expect(document.activeElement).toBe(activity.element.querySelector('ol'));
  });

  it('says when there is nothing yet, and when it could not load', async () => {
    const { activity, host, status, button, lines } = setup([]);
    await activity.show(TASK, 'T-1');
    expect(status()).toMatch(/^Nothing has happened/);
    host.fail(true);
    await activity.refresh();
    expect(status()).toBe('Could not load the activity.');
    host.fail(false);
    button('Try again')?.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(status()).toMatch(/^Nothing has happened/);
    expect(lines()).toEqual([]);
  });

  it('drops an answer for a task that is no longer open', async () => {
    const log = [entry(), entry({ taskId: OTHER })];
    const { activity, lines } = setup(log);
    const first = activity.show(TASK, 'T-1');
    await activity.show(OTHER, 'T-2');
    await first;
    expect(lines()).toHaveLength(1);
    expect(
      activity.element.querySelector('ol')?.getAttribute('aria-label'),
    ).toBe('Activity of T-2');
    await activity.show(undefined);
    expect(activity.element.hidden).toBe(true);
  });
});

describe('withEntry', () => {
  it('puts a new entry first and an answered one in its place', () => {
    const [a, b] = [entry(), entry()];
    const c = entry();
    expect(withEntry([b, a], c)).toEqual([c, b, a]);
    const b2 = { ...b, changes: [] };
    expect(withEntry([b, a], b2)).toEqual([b2, a]);
  });
});

describe('comments', () => {
  const BOX = 'Comment on T-1';

  it('writes a comment, which shows first, and empties the box', async () => {
    const t = setup([entry()]);
    await t.activity.show(TASK, 'T-1');
    const send = t.button('Comment')!;
    expect(send.disabled).toBe(true);
    t.editors.type(BOX, 'Looks good to me');
    expect(send.disabled).toBe(false);
    send.click();
    await t.flush();
    expect(sent(t.host.api.call, 'tasks.comments.add')).toBe(
      'Looks good to me',
    );
    expect(t.lines()[0]).toBe('You commented');
    expect(t.bodies()).toEqual(['Looks good to me']);
    expect(t.editors.held(BOX)).toBe('');
    expect(t.stored.size).toBe(0);
  });

  it('sends on Ctrl+Enter, and keeps the words when the host is away', async () => {
    const t = setup([]);
    await t.activity.show(TASK, 'T-1');
    t.editors.type(BOX, 'Ship it');
    t.host.fail(true);
    const box = t.activity.element.querySelector('.task-comment-editor')!;
    box.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        ctrlKey: true,
        metaKey: true,
        bubbles: true,
      }),
    );
    await t.flush();
    expect(t.onError).toHaveBeenCalled();
    expect(t.editors.held(BOX)).toBe('Ship it');
    expect(t.button('Comment')?.disabled).toBe(false);
  });

  it('keeps an unsent comment per task, across switching tasks', async () => {
    const t = setup([]);
    await t.activity.show(TASK, 'T-1');
    t.editors.type(BOX, 'Half a thought');
    await t.activity.show(OTHER, 'T-2');
    expect(t.editors.held('Comment on T-2')).toBe('');
    await t.activity.show(TASK, 'T-1');
    expect(t.editors.held(BOX)).toBe('Half a thought');
  });

  it('shows comments read-only, with Edit and Delete on the user’s own only', async () => {
    const t = setup([
      commented('From an agent', { kind: 'agent', name: 'Codex', runId: RUN }),
      commented('Mine'),
    ]);
    await t.activity.show(TASK, 'T-1');
    expect(t.lines()).toEqual(['You commented', 'Codex commented']);
    expect(t.bodies()).toEqual(['Mine', 'From an agent']);
    const readOnly = t.editors.mounted.filter((m) => !m.editable);
    expect(readOnly.map((m) => m.label)).toEqual([
      'Comment by You',
      'Comment by Codex',
    ]);
    const visible = (name: string) =>
      [...t.activity.element.querySelectorAll('button')].filter(
        (b) => b.textContent === name && !b.hidden,
      ).length;
    expect(visible('Edit')).toBe(1);
    expect(visible('Delete')).toBe(1);
  });

  it('edits a comment in place, and Esc puts it back as it was', async () => {
    const t = setup([commented('Frist')]);
    await t.activity.show(TASK, 'T-1');
    t.button('Edit')!.click();
    expect(t.bodies()).toEqual([]);
    t.editors.type('Edit your comment', 'Oops');
    t.activity.element
      .querySelector('.task-comment .task-comment-form')!
      .dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
    expect(t.bodies()).toEqual(['Frist']);
    expect(document.activeElement?.textContent).not.toBe('Save');

    t.button('Edit')!.click();
    t.editors.type('Edit your comment', 'First');
    t.button('Save')!.click();
    await t.flush();
    expect(sent(t.host.api.call, 'tasks.comments.edit')).toBe('First');
    expect(t.bodies()).toEqual(['First']);
    expect(t.lines()[0]).toBe('You commented · edited');
  });

  it('keeps Esc in the comment: a menu closes, then the edit, never the task', async () => {
    const t = setup([commented('Frist')]);
    await t.activity.show(TASK, 'T-1');
    const outside = vi.fn();
    t.activity.element.addEventListener('keydown', outside);
    t.button('Edit')!.click();
    const editing = t.activity.element.querySelector<HTMLElement>(
      '.task-comment .task-comment-form .fake-editor',
    )!;
    const menu = document.body.appendChild(document.createElement('div'));
    menu.className = 'suggest-menu';
    const esc = () => {
      const event = new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      });
      // The editor's own keymap marks every Esc as handled.
      event.preventDefault();
      editing.dispatchEvent(event);
    };
    esc();
    expect(t.bodies()).toEqual([]);
    menu.remove();
    esc();
    expect(t.bodies()).toEqual(['Frist']);
    expect(outside).not.toHaveBeenCalled();
  });

  it('keeps an edit under way while other changes arrive', async () => {
    const log = [commented('Draft')];
    const t = setup(log);
    await t.activity.show(TASK, 'T-1');
    t.button('Edit')!.click();
    const form = t.activity.element.querySelector('.task-comment-form')!;
    const editing = form.querySelector<HTMLElement>('.fake-editor')!;
    editing.focus();
    t.editors.type('Edit your comment', 'Draft, better');
    log.push(entry({ changes: [{ field: 'kind', from: 'task', to: 'epic' }] }));
    t.host.changed();
    await t.flush();
    expect(t.lines()[0]).toBe('You made it an epic');
    expect(form.isConnected).toBe(true);
    expect(document.activeElement).toBe(editing);
    expect(t.editors.held('Edit your comment')).toBe('Draft, better');
  });

  it('saves an edit left open when the task closes', async () => {
    const t = setup([commented('Before')]);
    await t.activity.show(TASK, 'T-1');
    t.button('Edit')!.click();
    t.editors.type('Edit your comment', 'After');
    await t.activity.show(undefined);
    expect(sent(t.host.api.call, 'tasks.comments.edit')).toBe('After');
  });

  it('deletes a comment, says so in the feed, and undoes it', async () => {
    const t = setup([commented('Wrong task')]);
    await t.activity.show(TASK, 'T-1');
    t.button('Delete')!.focus();
    t.button('Delete')!.click();
    await t.flush();
    expect(t.lines()[0]).toBe('You wrote a comment, since deleted');
    expect(t.bodies()).toEqual([]);
    expect(t.button('Edit')).toBeUndefined();
    // Focus never falls to the page.
    expect(document.activeElement).toBe(t.activity.element.querySelector('ol'));
    expect(t.notify).toHaveBeenCalledWith('Comment deleted.', {
      label: 'Undo',
      name: 'Undo: comment deleted',
      run: expect.any(Function),
    });
    const [[, undo]] = t.notify.mock.calls as [[string, { run(): void }]];
    undo.run();
    await t.flush();
    expect(sent(t.host.api.call, 'tasks.comments.restore')).toBe('Wrong task');
    expect(t.lines()[0]).toBe('You commented');
    expect(t.bodies()).toEqual(['Wrong task']);
  });
});
