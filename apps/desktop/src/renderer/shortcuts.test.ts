// @vitest-environment happy-dom
import type {
  HostEvent,
  RecentItem,
  Shortcut,
  Shortcuts,
} from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createShortcuts } from './shortcuts.ts';

const PAGE = '00000000-0000-4000-8000-000000000001';
const OTHER = '00000000-0000-4000-8000-000000000002';
const TASK = '00000000-0000-4000-8000-000000000003';
const DESIGN = '00000000-0000-4000-8000-000000000004';

const page = (id: string, title: string): Shortcut => ({
  kind: 'page',
  id,
  title,
});
const task: Shortcut = { kind: 'task', id: TASK, title: 'Ship', key: 'T-4' };

/** A fake host that keeps both lists the way the real one does. */
function setup(initial: Partial<Shortcuts> = {}) {
  document.body.innerHTML = '<nav id="shortcuts" hidden></nav>';
  const root = document.querySelector<HTMLElement>('#shortcuts')!;
  const titles = new Map([
    [PAGE, 'Plans'],
    [OTHER, 'Notes'],
    [TASK, 'Ship'],
  ]);
  const lists: Shortcuts = { favourites: [], recent: [], ...initial };
  const item = (kind: 'page' | 'task', id: string): Shortcut =>
    kind === 'task' ? task : page(id, titles.get(id)!);
  let fail = false;
  const listeners: ((event: HostEvent) => void)[] = [];
  const call = vi.fn(async (method: string, params?: unknown) => {
    await Promise.resolve();
    if (fail) throw new Error('Host away');
    const { kind, id, starred } = (params ?? {}) as {
      kind: 'page' | 'task';
      id: string;
      starred?: boolean;
    };
    if (method === 'shortcuts.star') {
      lists.favourites = lists.favourites.filter((s) => s.id !== id);
      if (starred) lists.favourites.push(item(kind, id));
    } else if (method === 'shortcuts.opened') {
      lists.recent = [
        item(kind, id),
        ...lists.recent.filter((s) => s.id !== id),
      ].slice(0, 10);
    }
    return structuredClone(lists);
  });
  const open = vi.fn();
  const onError = vi.fn();
  const view = createShortcuts({
    root,
    api: {
      call: call as never,
      onHostEvent: (listener) => {
        listeners.push(listener);
        return () => undefined;
      },
    },
    open,
    pageIcon: (id) => (id === DESIGN ? '🎮' : ''),
    onError,
  });
  const labels = (section: 'favourites' | 'recent') =>
    [
      ...root.querySelectorAll<HTMLElement>(
        `[aria-labelledby="shortcuts-${section}"] .shortcut-open`,
      ),
    ].map((button) => button.textContent);
  return {
    root,
    view,
    call,
    open,
    onError,
    lists,
    labels,
    titles,
    failNext: (value: boolean) => (fail = value),
    emit: (event: HostEvent) => listeners.forEach((l) => l(event)),
  };
}

afterEach(() => vi.useRealTimers());

describe('shortcuts', () => {
  it('marks conversations and follows their renames and deletes', async () => {
    vi.useFakeTimers();
    const chat: Shortcut = { kind: 'conversation', id: OTHER, title: 'Ideas' };
    const { view, labels, call, emit, open, root } = setup({ recent: [chat] });
    await view.refresh();
    expect(labels('recent')).toEqual(['Ideas, conversation']);
    expect(root.querySelector<SVGElement>('.item-kind svg')?.dataset.icon).toBe(
      'chat',
    );
    root.querySelector<HTMLElement>('.shortcut-open')!.click();
    expect(open).toHaveBeenCalledWith({ kind: 'conversation', id: OTHER });

    const changed = (title: string): HostEvent => ({
      type: 'event',
      event: 'conversations.changed',
      data: {
        conversation: {
          id: OTHER,
          title,
          status: 'answering',
          ai: null,
          projectId: null,
          createdAt: '2026-12-09T09:00:00.000Z',
          updatedAt: '2026-12-09T09:00:00.000Z',
        },
      },
    });
    call.mockClear();
    // A reply on its way changes nothing the lists show.
    emit(changed('Ideas'));
    await vi.advanceTimersByTimeAsync(200);
    expect(call).not.toHaveBeenCalled();
    emit(changed('Combat ideas'));
    await vi.advanceTimersByTimeAsync(200);
    expect(call).toHaveBeenCalledWith('shortcuts.list');
    call.mockClear();
    emit({
      type: 'event',
      event: 'conversations.deleted',
      data: { id: OTHER },
    });
    await vi.advanceTimersByTimeAsync(200);
    expect(call).toHaveBeenCalledWith('shortcuts.list');
  });

  it('marks mail and runs, opens them, and follows a gone message or a renamed run', async () => {
    vi.useFakeTimers();
    const message: RecentItem = { kind: 'mail', id: '42', title: '' };
    const run: RecentItem = { kind: 'run', id: TASK, title: 'Fix login' };
    const { view, labels, call, emit, open, root } = setup({
      recent: [message, run],
    });
    await view.refresh();
    expect(labels('recent')).toEqual([
      '(no subject), mail',
      'Fix login, agent run',
    ]);
    const marks = [...root.querySelectorAll<SVGElement>('.item-kind svg')];
    expect(marks.map((mark) => mark.dataset.icon)).toEqual(['mail', 'agents']);
    const buttons = root.querySelectorAll<HTMLElement>('.shortcut-open');
    expect(buttons[1]?.title).toBe('Open agent run');
    buttons[0]!.click();
    buttons[1]!.click();
    expect(open.mock.calls).toEqual([
      [{ kind: 'mail', id: '42' }],
      [{ kind: 'run', id: TASK }],
    ]);

    const runChanged = (title: string) =>
      ({
        type: 'event',
        event: 'runs.changed',
        data: { run: { id: TASK, title } },
      }) as never;
    const mailChanged = {
      type: 'event',
      event: 'mail.changed',
      data: { status: {} },
    } as never;
    call.mockClear();
    // A run's progress changes nothing the list shows; a new title does.
    emit(runChanged('Fix login'));
    await vi.advanceTimersByTimeAsync(200);
    expect(call).not.toHaveBeenCalled();
    emit(runChanged('Fix the login form'));
    await vi.advanceTimersByTimeAsync(200);
    expect(call).toHaveBeenCalledWith('shortcuts.list');
    // A check of the inbox may have taken a listed message away.
    call.mockClear();
    emit(mailChanged);
    await vi.advanceTimersByTimeAsync(200);
    expect(call).toHaveBeenCalledWith('shortcuts.list');
  });

  it('asks nothing when the inbox changes and Recent lists no mail', async () => {
    vi.useFakeTimers();
    const { view, call, emit } = setup({ recent: [page(PAGE, 'Plans')] });
    await view.refresh();
    call.mockClear();
    emit({
      type: 'event',
      event: 'mail.changed',
      data: { status: {} },
    } as never);
    await vi.advanceTimersByTimeAsync(200);
    expect(call).not.toHaveBeenCalled();
  });

  it('records each message a view shows once, and gives the page back as it hides', async () => {
    const { root, view, call } = setup({ recent: [page(PAGE, 'Plans')] });
    await view.refresh();
    view.setCurrent({ kind: 'page', id: PAGE });
    const mail = view.follow('mail', () => PAGE);
    mail.shown('7');
    mail.shown('7');
    expect(view.current()).toEqual({ kind: 'mail', id: '7' });
    expect(root.querySelector('[aria-current]')).toBeNull();
    const opened = call.mock.calls.filter(([m]) => m === 'shortcuts.opened');
    expect(opened).toEqual([['shortcuts.opened', { kind: 'mail', id: '7' }]]);

    // Another kind of view took over: hiding Mail leaves its mark alone.
    view.setCurrent({ kind: 'conversation', id: OTHER });
    mail.hidden();
    expect(view.current()).toEqual({ kind: 'conversation', id: OTHER });

    const runs = view.follow('run', () => PAGE);
    runs.shown(TASK);
    runs.shown(undefined);
    expect(view.current()).toBeUndefined();
    runs.shown(TASK);
    runs.hidden();
    expect(view.current()).toEqual({ kind: 'page', id: PAGE });
  });

  it('shows both lists and hides itself while they are empty', async () => {
    const empty = setup();
    await empty.view.refresh();
    expect(empty.root.hidden).toBe(true);

    const { root, view, labels } = setup({
      favourites: [page(PAGE, 'Plans'), task],
      recent: [page(OTHER, '')],
    });
    await view.refresh();
    expect(root.hidden).toBe(false);
    expect(labels('favourites')).toEqual(['Plans', 'T-4 Ship']);
    expect(labels('recent')).toEqual(['Untitled']);
  });

  it('marks a page with its icon, and only a page', async () => {
    const { root, view, labels } = setup({
      favourites: [page(DESIGN, 'Design'), task],
    });
    await view.refresh();
    expect(labels('favourites')).toEqual(['🎮Design', 'T-4 Ship']);
    const marks = root.querySelectorAll('.page-icon');
    expect(marks).toHaveLength(1);
    expect(marks[0]?.getAttribute('aria-hidden')).toBe('true');
  });

  it('opens the page or task that is clicked', async () => {
    const { root, view, open } = setup({ favourites: [task] });
    await view.refresh();
    root.querySelector<HTMLButtonElement>('.shortcut-open')!.click();
    expect(open).toHaveBeenCalledWith({ kind: 'task', id: TASK });
  });

  it('records opened items and marks the current one', async () => {
    const { root, view, labels } = setup();
    view.opened({ kind: 'page', id: PAGE });
    view.opened({ kind: 'task', id: TASK });
    view.setCurrent({ kind: 'task', id: TASK });
    await vi.waitFor(() => expect(labels('recent')).toHaveLength(2));
    expect(labels('recent')).toEqual(['T-4 Ship', 'Plans']);
    expect(root.querySelector('[aria-current="page"]')?.textContent).toBe(
      'T-4 Ship',
    );
  });

  it('stars and unstars with the star button and keeps it in step', async () => {
    const { view, labels } = setup();
    await view.refresh();
    const star = view.starButton('page');
    expect(star.element.hidden).toBe(true);
    star.show(PAGE);
    expect(star.element.getAttribute('aria-pressed')).toBe('false');

    star.element.click();
    // Pressed at once, before the host answers.
    expect(star.element.getAttribute('aria-pressed')).toBe('true');
    await vi.waitFor(() => expect(labels('favourites')).toEqual(['Plans']));

    star.show(OTHER);
    expect(star.element.getAttribute('aria-pressed')).toBe('false');
    star.show(PAGE);
    await view.toggle({ kind: 'page', id: PAGE });
    expect(star.element.getAttribute('aria-pressed')).toBe('false');
    expect(labels('favourites')).toEqual([]);
  });

  it('unstars from the Favourites list', async () => {
    const { root, view, lists } = setup({ favourites: [page(PAGE, 'Plans')] });
    await view.refresh();
    const unstar = root.querySelector<HTMLButtonElement>('.shortcut .icon')!;
    expect(unstar.getAttribute('aria-label')).toBe(
      'Remove Plans from favourites',
    );
    unstar.click();
    await vi.waitFor(() => expect(lists.favourites).toEqual([]));
    expect(root.hidden).toBe(true);
  });

  it('undoes a star the host refuses and says so', async () => {
    const { view, onError, failNext } = setup();
    await view.refresh();
    const star = view.starButton('page');
    star.show(PAGE);
    failNext(true);
    await view.toggle({ kind: 'page', id: PAGE });
    expect(star.element.getAttribute('aria-pressed')).toBe('false');
    expect(onError).toHaveBeenCalledWith(new Error('Host away'));
  });

  it('keeps the newest answer when an older one arrives late', async () => {
    const { view, call, labels } = setup();
    let release: (value: Shortcuts) => void = () => undefined;
    call.mockImplementationOnce(
      () => new Promise((resolve) => (release = resolve)),
    );
    const slow = view.refresh();
    await view.toggle({ kind: 'page', id: PAGE });
    expect(labels('favourites')).toEqual(['Plans']);
    release({ favourites: [], recent: [] });
    await slow;
    expect(labels('favourites')).toEqual(['Plans']);
  });

  it('keeps a star clicked while an earlier answer was on its way', async () => {
    const { view, call, labels } = setup();
    await view.refresh();
    let release: (value: Shortcuts) => void = () => undefined;
    call.mockImplementationOnce(
      () => new Promise((resolve) => (release = resolve)),
    );
    const slow = view.refresh();
    const star = view.starButton('page');
    star.show(PAGE);
    const starring = view.toggle({ kind: 'page', id: PAGE });
    // The old answer lands first and knows nothing of the star.
    release({ favourites: [], recent: [] });
    await slow;
    expect(star.element.getAttribute('aria-pressed')).toBe('true');
    // A second click in the gap unstars rather than starring twice.
    const unstarring = view.toggle({ kind: 'page', id: PAGE });
    expect(star.element.getAttribute('aria-pressed')).toBe('false');
    await Promise.all([starring, unstarring]);
    expect(star.element.getAttribute('aria-pressed')).toBe('false');
    expect(labels('favourites')).toEqual([]);
    expect(
      call.mock.calls
        .filter(([method]) => method === 'shortcuts.star')
        .map(([, params]) => (params as { starred: boolean }).starred),
    ).toEqual([true, false]);
  });

  it('never draws a favourite before the host has its title', async () => {
    const { view, labels } = setup();
    await view.refresh();
    const starring = view.toggle({ kind: 'page', id: PAGE });
    view.setCurrent({ kind: 'page', id: PAGE });
    expect(labels('favourites')).toEqual([]);
    await starring;
    expect(labels('favourites')).toEqual(['Plans']);
  });

  it('fetches again after this window changed something', async () => {
    vi.useFakeTimers();
    const { view, call, lists, labels } = setup();
    await view.refresh();
    lists.recent = [page(OTHER, 'Notes')];
    view.changed();
    view.changed();
    await vi.advanceTimersByTimeAsync(150);
    expect(call).toHaveBeenCalledTimes(2);
    expect(labels('recent')).toEqual(['Notes']);
  });

  it('fetches again once after changes made elsewhere', async () => {
    vi.useFakeTimers();
    const { view, call, emit, lists, labels, titles } = setup();
    await view.refresh();
    call.mockClear();
    lists.favourites = [page(PAGE, 'Renamed')];
    titles.set(PAGE, 'Renamed');
    emit({
      type: 'event',
      event: 'pages.changed',
      data: { version: 1, trash: false },
    });
    emit({ type: 'event', event: 'shortcuts.changed', data: {} });
    emit({
      type: 'event',
      event: 'tasks.changed',
      data: { version: 1, trash: false },
    });
    await vi.advanceTimersByTimeAsync(150);
    expect(call).toHaveBeenCalledTimes(1);
    expect(labels('favourites')).toEqual(['Renamed']);
  });

  it('shows a title still being typed over the stored one', async () => {
    document.body.innerHTML = '<nav id="shortcuts"></nav>';
    const view = createShortcuts({
      root: document.querySelector<HTMLElement>('#shortcuts')!,
      api: {
        call: (async () => ({
          favourites: [page(PAGE, 'Old')],
          recent: [page(PAGE, 'Old')],
        })) as never,
        onHostEvent: () => () => undefined,
      },
      open: () => undefined,
      localTitle: ({ id }) => (id === PAGE ? 'New' : undefined),
      onError: () => undefined,
      onChange: (lists) => drawn.push(lists),
    });
    const drawn: Shortcuts[] = [];
    await view.refresh();
    expect(document.querySelector('.shortcut-open')?.textContent).toBe('New');
    // Home lists Recent too, with the same titles.
    expect(drawn.at(-1)?.recent.map((item) => item.title)).toEqual(['New']);
  });
});
