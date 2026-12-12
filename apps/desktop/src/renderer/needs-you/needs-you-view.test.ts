// @vitest-environment happy-dom
import type { NeedsYouItem, Project } from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createNeedsYouView } from './needs-you-view.ts';
import { failed, permission, PROJECT, review, RUN_B } from './test-items.ts';

const NOW = new Date('2026-12-12T09:00:00.000Z');
const settle = () => new Promise((resolve) => setTimeout(resolve));

const LANTERN: Project = {
  id: PROJECT,
  name: 'Lantern Keeper',
  icon: '',
  color: 'blue',
} as Project;

function setup(start: NeedsYouItem[]) {
  document.body.innerHTML = '<section id="needs-you" hidden></section>';
  const root = document.querySelector<HTMLElement>('#needs-you')!;
  let items = start;
  let removed: NeedsYouItem[] = [];
  const api = {
    call: vi.fn((method: string, params?: unknown): Promise<unknown> => {
      switch (method) {
        case 'needsYou.list':
          return Promise.resolve({ items, count: items.length });
        case 'needsYou.answer':
        case 'needsYou.done': {
          const keys =
            method === 'needsYou.done'
              ? (params as { keys: string[] }).keys
              : [(params as { key: string }).key];
          removed = items.filter((item) => keys.includes(item.key));
          items = items.filter((item) => !keys.includes(item.key));
          return Promise.resolve(
            method === 'needsYou.done'
              ? { done: removed.length, keys: removed.map((item) => item.key) }
              : { answered: true },
          );
        }
        case 'needsYou.undone':
          items = [...items, ...removed];
          return Promise.resolve({ undone: removed.length });
        case 'needsYou.markRead':
          return Promise.resolve({ changed: 1 });
        case 'runs.review':
          return Promise.resolve({
            summary: 'Added a pause menu.',
            files: [{ path: 'src/pause.ts', added: 40, removed: 2 }],
            diff: '',
            truncated: false,
            tests: { command: 'pnpm test', output: 'ok', isError: false },
          });
        default:
          return Promise.resolve({});
      }
    }),
  };
  const openRun = vi.fn();
  const showNotice = vi.fn();
  const view = createNeedsYouView({
    root,
    api: api as never,
    projects: () => [LANTERN],
    openRun,
    openRuns: vi.fn(),
    showNotice,
    onError: (error) => {
      throw error;
    },
    now: () => NOW,
  });
  const calls = (method: string) =>
    api.call.mock.calls.filter(([name]) => name === method);
  const rows = () => [
    ...root.querySelectorAll<HTMLButtonElement>('.needs-you-row'),
  ];
  const button = (text: string) =>
    [...root.querySelectorAll<HTMLButtonElement>('button')].find(
      (candidate) => candidate.textContent === text,
    );
  const key = (name: string, init: KeyboardEventInit = {}) =>
    (document.activeElement ?? root).dispatchEvent(
      new KeyboardEvent('keydown', { key: name, bubbles: true, ...init }),
    );
  return {
    root,
    view,
    api,
    openRun,
    showNotice,
    calls,
    rows,
    button,
    key,
    setItems: (next: NeedsYouItem[]) => (items = next),
  };
}

async function opened(start: NeedsYouItem[]) {
  const parts = setup(start);
  parts.view.setConnected(true);
  parts.view.show();
  await settle();
  return parts;
}

afterEach(() => localStorage.clear());

describe('Needs you', () => {
  it('lists what waits in its groups, most urgent first', async () => {
    const { root, rows } = await opened([failed(), review(), permission()]);
    expect(
      [...root.querySelectorAll('.needs-you-group-name')].map(
        (heading) => heading.textContent,
      ),
    ).toEqual([
      'Questions and permissions1',
      'Plans and reviews1',
      'Problems1',
    ]);
    expect(rows().map((row) => row.dataset.key)).toEqual([
      permission().key,
      review().key,
      failed().key,
    ]);
    expect(rows()[0]!.dataset.read).toBe('false');
    expect(rows()[0]!.getAttribute('aria-label')).toContain(
      'in Lantern Keeper',
    );
  });

  it('asks the host in the order picked, which outlives the window', async () => {
    localStorage.setItem('ariadne:needs-you-order', 'newest');
    const { calls } = await opened([permission()]);
    expect(calls('needsYou.list')[0]?.[1]).toEqual({ order: 'newest' });
  });

  it('allows a permission prompt in place, then moves to the next item', async () => {
    const { rows, button, calls, root } = await opened([
      permission(),
      review(),
    ]);
    rows()[0]!.click();
    // Marking it read draws the row again; the keyboard stays on it.
    expect(document.activeElement).toBe(rows()[0]);
    expect(calls('needsYou.markRead')[0]?.[1]).toEqual({
      keys: [permission().key],
      read: true,
    });
    expect(root.querySelector('.needs-you-input')?.textContent).toContain(
      'adb logcat -c',
    );
    const allow = button('Allow once')!;
    allow.focus();
    allow.click();
    expect(allow.textContent).toBe('Allowing…');
    expect(allow.disabled).toBe(true);
    // The window drops focus from a button that turns off.
    allow.blur();
    await settle();
    expect(calls('needsYou.answer')[0]?.[1]).toEqual({
      key: permission().key,
      answer: { kind: 'permission', allow: true },
    });
    expect(rows().map((row) => row.dataset.key)).toEqual([review().key]);
    expect(rows()[0]!.getAttribute('aria-current')).toBe('true');
    expect(document.activeElement).toBe(rows()[0]);
  });

  it('denies with the note typed for the agent', async () => {
    const { rows, button, calls, root } = await opened([permission()]);
    rows()[0]!.click();
    root.querySelector<HTMLTextAreaElement>('.needs-you-note')!.value =
      ' use the emulator instead ';
    button('Deny')!.click();
    await settle();
    expect(calls('needsYou.answer')[0]?.[1]).toEqual({
      key: permission().key,
      answer: {
        kind: 'permission',
        allow: false,
        message: 'use the emulator instead',
      },
    });
    expect(root.querySelector('.empty-state')?.hasAttribute('hidden')).toBe(
      false,
    );
  });

  it('moves with J and K and answers with A from the list', async () => {
    const { rows, key, calls } = await opened([permission(), failed()]);
    rows()[0]!.focus();
    key('j');
    expect(document.activeElement).toBe(rows()[1]);
    expect(rows()[1]!.getAttribute('aria-current')).toBe('true');
    // A failed run can't be allowed; A does nothing there.
    key('a');
    expect(calls('needsYou.answer')).toHaveLength(0);
    key('k');
    key('a');
    await settle();
    expect(calls('needsYou.answer')).toHaveLength(1);
  });

  it('marks a failed run done with E, and opens its run with O', async () => {
    const { rows, key, calls, openRun } = await opened([failed()]);
    rows()[0]!.click();
    rows()[0]!.focus();
    key('o');
    expect(openRun).toHaveBeenCalledWith(failed().runId);
    key('e');
    await settle();
    expect(calls('needsYou.done')[0]?.[1]).toEqual({ keys: [failed().key] });
  });

  it('never marks a permission prompt done: it needs an answer', async () => {
    const { rows, key, calls } = await opened([permission()]);
    rows()[0]!.click();
    rows()[0]!.focus();
    key('e');
    expect(calls('needsYou.done')).toHaveLength(0);
  });

  it('shows a review’s summary, changes and checks, and discards on a second press', async () => {
    const { rows, root, button, calls } = await opened([review()]);
    rows()[0]!.click();
    await settle();
    const text = root.querySelector('.needs-you-pane')!.textContent;
    expect(text).toContain('Added a pause menu.');
    expect(text).toContain('1 file changed, +40 −2');
    expect(text).toContain('Checks passed: pnpm test');
    button('Discard')!.click();
    expect(calls('runs.discard')).toHaveLength(0);
    button('Click again to discard')!.click();
    await settle();
    expect(calls('runs.discard')[0]?.[1]).toEqual({ id: RUN_B });
  });

  it('marks everything read, and U marks one unread again', async () => {
    const { rows, button, calls, key } = await opened([permission(), failed()]);
    button('Mark all read')!.click();
    expect(calls('needsYou.markRead')[0]?.[1]).toEqual({
      keys: [permission().key, failed().key],
      read: true,
    });
    expect(rows().every((row) => row.dataset.read === 'true')).toBe(true);
    expect(button('Mark all read')!.disabled).toBe(true);
    rows()[0]!.click();
    rows()[0]!.focus();
    key('u');
    expect(calls('needsYou.markRead').at(-1)?.[1]).toEqual({
      keys: [permission().key],
      read: false,
    });
  });

  it('follows an item answered elsewhere to the next one', async () => {
    const { rows, view, setItems } = await opened([permission(), failed()]);
    rows()[0]!.click();
    rows()[0]!.focus();
    setItems([failed()]);
    view.changed();
    await settle();
    expect(rows()).toHaveLength(1);
    expect(rows()[0]!.getAttribute('aria-current')).toBe('true');
    expect(document.activeElement).toBe(rows()[0]);
  });

  it('keeps the list read-only while the host is away', async () => {
    const { rows, root, button, view } = await opened([permission()]);
    rows()[0]!.click();
    view.setConnected(false);
    expect(root.querySelector('.needs-you-status')?.textContent).toContain(
      'Reconnecting…',
    );
    expect(rows()).toHaveLength(1);
    expect(button('Allow once')!.disabled).toBe(true);
    expect(button('Mark all read')!.disabled).toBe(true);
    view.setConnected(true);
    await settle();
    expect(button('Allow once')!.disabled).toBe(false);
  });

  it('says what goes here when nothing waits', async () => {
    const { root } = await opened([]);
    const empty = root.querySelector<HTMLElement>('.empty-state')!;
    expect(empty.hidden).toBe(false);
    expect(empty.textContent).toContain('Nothing needs you.');
  });

  it('says it is loading until the first list arrives', () => {
    const { root, view } = setup([permission()]);
    view.show();
    expect(
      root.querySelector<HTMLElement>('.needs-you-placeholder')!.hidden,
    ).toBe(false);
  });

  it('filters by project, kind and agent, kept for the next launch', async () => {
    const { root, rows, view } = await opened([
      permission(),
      review(),
      failed(),
    ]);
    const filters = root.querySelector('.needs-you-filters')!;
    expect(filters.textContent).toContain('Filter');
    const pick = (label: string, value: string) => {
      const picker = root.querySelector<HTMLElement & { value: string }>(
        `[aria-label="${label}"]`,
      )!;
      picker.value = value;
      picker.dispatchEvent(new Event('change'));
    };
    pick('Filter by agent', 'claude');
    expect(rows().map((row) => row.dataset.key)).toEqual([
      permission().key,
      failed().key,
    ]);
    pick('Filter by project', 'none');
    expect(rows().map((row) => row.dataset.key)).toEqual([failed().key]);
    // Group counts follow the filters.
    expect(root.querySelector('.needs-you-group-name')?.textContent).toBe(
      'Problems1',
    );
    expect(
      JSON.parse(localStorage.getItem('ariadne:needs-you-filters')!),
    ).toEqual({ project: 'none', kind: 'any', agent: 'claude' });

    // A new window starts with them on.
    view.hide();
    const again = await opened([permission(), review(), failed()]);
    expect(again.rows().map((row) => row.dataset.key)).toEqual([failed().key]);
  });

  it('says when the filters hide everything, and clears them', async () => {
    localStorage.setItem(
      'ariadne:needs-you-filters',
      JSON.stringify({ kind: 'review' }),
    );
    const { root, rows, button } = await opened([permission(), failed()]);
    expect(rows()).toHaveLength(0);
    const hidden = [...root.querySelectorAll<HTMLElement>('.empty-state')].find(
      (state) => !state.hidden,
    )!;
    expect(hidden.textContent).toContain(
      'Nothing matches these filters. 2 items that wait on you are hidden.',
    );
    button('Clear filters')!.click();
    expect(rows()).toHaveLength(2);
    expect(localStorage.getItem('ariadne:needs-you-filters')).toBe(
      JSON.stringify({ project: 'any', kind: 'any', agent: 'any' }),
    );
  });

  it('selects with X, Ctrl-click and Shift-click, and Escape clears it first', async () => {
    const { root, rows, key } = await opened([
      permission(),
      review(),
      failed(),
    ]);
    const bar = root.querySelector<HTMLElement>('.needs-you-pick-bar')!;
    expect(bar.hidden).toBe(true);
    rows()[0]!.focus();
    key('x');
    expect(rows()[0]!.dataset.picked).toBe('true');
    expect(rows()[0]!.getAttribute('aria-description')).toBe('Selected');
    expect(bar.hidden).toBe(false);
    expect(bar.textContent).toContain('1 item selected');
    // X didn't open it: nothing is shown in the pane yet.
    expect(rows()[0]!.getAttribute('aria-current')).toBe('false');

    rows()[2]!.dispatchEvent(
      new MouseEvent('click', { bubbles: true, shiftKey: true }),
    );
    expect(rows().map((row) => row.dataset.picked)).toEqual([
      'true',
      'true',
      'true',
    ]);
    rows()[1]!.dispatchEvent(
      new MouseEvent('click', { bubbles: true, ctrlKey: true }),
    );
    expect(rows()[1]!.dataset.picked).toBe('false');
    expect(bar.textContent).toContain('2 items selected');

    rows()[0]!.focus();
    key('Escape');
    expect(bar.hidden).toBe(true);
    expect(rows().every((row) => row.dataset.picked === 'false')).toBe(true);
  });

  it('marks everything selected done with E, leaving permission prompts, with Undo', async () => {
    const { rows, key, calls, showNotice } = await opened([
      permission(),
      review(),
      failed(),
    ]);
    rows()[0]!.focus();
    key('a', { ctrlKey: true });
    expect(rows().every((row) => row.dataset.picked === 'true')).toBe(true);
    key('e');
    await settle();
    expect(calls('needsYou.done')[0]?.[1]).toEqual({
      keys: [review().key, failed().key],
    });
    expect(calls('needsYou.answer')).toHaveLength(0);
    expect(rows().map((row) => row.dataset.key)).toEqual([permission().key]);
    const [text, action] = showNotice.mock.calls.at(-1) as [
      string,
      { label: string; run(): void },
    ];
    expect(text).toBe(
      'Marked 2 items done. 1 permission prompt still waits for your answer.',
    );
    expect(action.label).toBe('Undo');
    action.run();
    await settle();
    expect(calls('needsYou.undone')[0]?.[1]).toEqual({
      keys: [review().key, failed().key],
    });
    expect(rows()).toHaveLength(3);
  });

  it('refuses Mark done for permission prompts alone, and marks them read or unread with U', async () => {
    const second = permission({
      key: 'permission:other',
      title: 'Run the tests',
    });
    const { root, rows, key, calls, button } = await opened([
      permission(),
      second,
    ]);
    rows()[0]!.focus();
    key('a', { ctrlKey: true });
    const done = button('Mark done')!;
    expect(done.getAttribute('aria-disabled')).toBe('true');
    expect(done.title).toContain('wait for your answer');
    done.click();
    expect(calls('needsYou.done')).toHaveLength(0);

    expect(button('Mark read')!.title).toBe('Mark read (U)');
    key('u');
    expect(calls('needsYou.markRead').at(-1)?.[1]).toEqual({
      keys: [permission().key, second.key],
      read: true,
    });
    expect(root.querySelector('.needs-you-pick-bar')?.textContent).toContain(
      'Mark unread',
    );
    key('u');
    expect(calls('needsYou.markRead').at(-1)?.[1]).toEqual({
      keys: [permission().key, second.key],
      read: false,
    });
  });

  it('keeps the keyboard on the list when the selected rows it was on leave', async () => {
    const { rows, key } = await opened([permission(), review(), failed()]);
    rows()[0]!.click();
    rows()[1]!.dispatchEvent(
      new MouseEvent('click', { bubbles: true, ctrlKey: true }),
    );
    rows()[2]!.dispatchEvent(
      new MouseEvent('click', { bubbles: true, ctrlKey: true }),
    );
    expect(document.activeElement).toBe(rows()[2]);
    key('e');
    await settle();
    expect(rows().map((row) => row.dataset.key)).toEqual([permission().key]);
    expect(document.activeElement).toBe(rows()[0]);
  });

  it('offers Undo after marking one item done from its pane', async () => {
    const { root, rows, calls, showNotice } = await opened([failed()]);
    rows()[0]!.click();
    [...root.querySelectorAll<HTMLButtonElement>('.needs-you-pane button')]
      .find((each) => each.textContent === 'Mark done')!
      .click();
    await settle();
    expect(calls('needsYou.done')[0]?.[1]).toEqual({ keys: [failed().key] });
    expect(showNotice).toHaveBeenLastCalledWith(
      'Marked done.',
      expect.objectContaining({ label: 'Undo' }),
    );
  });
});
