// @vitest-environment happy-dom
import type { HostEvent, PassageGroup } from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCommandRegistry } from '../commands/registry.ts';
import type { NoticeAction } from '../notice.ts';
import type { Shell } from '../shell.ts';
import { createBacklinks, MENTIONS_OPEN_KEY } from './backlinks.ts';

const PAGE = '00000000-0000-4000-8000-000000000001';
const DESIGN = '00000000-0000-4000-8000-000000000002';
const NOTES = '00000000-0000-4000-8000-000000000003';
const LEVELS = '00000000-0000-4000-8000-000000000004';

const designGroup: PassageGroup = {
  id: DESIGN,
  title: 'Design',
  icon: '',
  passages: [
    {
      parts: [
        { text: 'The ' },
        { text: 'stale', pageId: PAGE, match: true },
        { text: ' rules use ' },
        { text: 'stale', pageId: LEVELS },
        { text: ' too.' },
      ],
      at: 0,
      cutBefore: true,
      cutAfter: false,
    },
  ],
};

const mention = (at: number, words: string) => ({
  parts: [{ text: words, match: true as const }, { text: ' is fun.' }],
  at,
  cutBefore: false,
  cutAfter: false,
});

const notesGroup: PassageGroup = {
  id: NOTES,
  title: 'Notes',
  icon: '📝',
  passages: [mention(0, 'Combat'), mention(1, 'combat')],
};

type Answer = (params: Record<string, unknown>) => unknown;

/** A window with page Combat open; the host answers from `answers`. */
function setup(answers: Record<string, Answer>) {
  document.body.innerHTML = '<section id="backlinks" hidden></section>';
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  const notices: { text: string; action?: NoticeAction }[] = [];
  const errors: unknown[] = [];
  const listeners: ((event: HostEvent) => void)[] = [];
  const opened: string[] = [];
  const shell = {
    api: {
      call: vi.fn((method: string, params: Record<string, unknown>) => {
        calls.push({ method, params });
        const answer = answers[method];
        return answer
          ? Promise.resolve().then(() => answer(params))
          : Promise.reject(new Error(`No answer for ${method}`));
      }),
      onHostEvent: (listener: (event: HostEvent) => void) =>
        listeners.push(listener),
    },
    commands: createCommandRegistry(() => {}),
    connected: true,
    current: { id: PAGE } as Shell['current'],
    pendingRenames: new Map<string, string>(),
    pagesById: new Map([
      [PAGE, { title: 'Combat' }],
      [LEVELS, { title: 'Levels' }],
    ]),
    focusedId: undefined as string | undefined,
    run: (work: Promise<unknown>) =>
      void work.catch((error: unknown) => errors.push(error)),
    showNotice: (text: string, action?: NoticeAction) =>
      notices.push({ text, ...(action ? { action } : {}) }),
    openPage: (id: string) => {
      opened.push(id);
      return Promise.resolve();
    },
  };
  const backlinks = createBacklinks(shell as unknown as Shell);
  const section = document.querySelector<HTMLElement>('#backlinks')!;
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  const toggle = () =>
    section.querySelector<HTMLButtonElement>('.backlinks-toggle')!;
  const parts = () =>
    [...section.querySelectorAll('.backlinks-part')] as HTMLElement[];
  const send = (event: HostEvent) => listeners.forEach((l) => l(event));
  return {
    shell,
    backlinks,
    section,
    calls,
    notices,
    errors,
    opened,
    settle,
    toggle,
    parts,
    send,
  };
}

afterEach(() => {
  localStorage.clear();
  document.body.innerHTML = '';
});

describe('Linked from', () => {
  it('shows each linking passage with the link marked and current titles', async () => {
    const { backlinks, section, settle, parts, opened } = setup({
      'backlinks.list': () => ({ pages: [designGroup], total: 1 }),
    });
    await backlinks.load();
    await settle();
    expect(section.hidden).toBe(false);
    const [linked] = parts();
    expect(linked!.querySelector('h2')!.textContent).toBe('Linked from 1');
    const passage =
      linked!.querySelector<HTMLButtonElement>('.backlink-passage')!;
    expect(passage.textContent).toBe('…The Combat rules use Levels too.');
    expect(passage.querySelector('mark')!.textContent).toBe('Combat');
    expect(passage.getAttribute('aria-label')).toBe(
      'Open Design at “The Combat rules use Levels too.”',
    );
    passage.click();
    await settle();
    expect(opened).toEqual([DESIGN]);
  });

  it('hides Linked from when nothing links here, and offers more pages', async () => {
    const { backlinks, settle, parts, calls } = setup({
      'backlinks.list': ({ limit }) => ({
        pages: limit === 100 ? [designGroup] : [designGroup, notesGroup],
        total: 150,
      }),
    });
    await backlinks.load();
    await settle();
    const more =
      parts()[0]!.querySelector<HTMLButtonElement>('.backlinks-more')!;
    expect(more.hidden).toBe(false);
    expect(more.textContent).toBe('Show 100 more');
    more.click();
    await settle();
    expect(calls.at(-1)).toEqual({
      method: 'backlinks.list',
      params: { id: PAGE, limit: 200 },
    });

    const empty = setup({ 'backlinks.list': () => ({ pages: [], total: 0 }) });
    await empty.backlinks.load();
    await empty.settle();
    expect(empty.parts()[0]!.hidden).toBe(true);
  });

  it('reloads when links to this page change, and keeps the newest answer', async () => {
    let answer = 0;
    const slow: ((value: unknown) => void)[] = [];
    const { backlinks, settle, parts, send } = setup({
      'backlinks.list': () => {
        answer += 1;
        if (answer === 1) return new Promise((resolve) => slow.push(resolve));
        return { pages: [designGroup], total: 1 };
      },
    });
    void backlinks.load();
    await settle();
    send({ type: 'event', event: 'backlinks.changed', data: { ids: [PAGE] } });
    await settle();
    // The first, older answer lands last and changes nothing.
    slow[0]!({ pages: [], total: 0 });
    await settle();
    expect(parts()[0]!.hidden).toBe(false);
  });
});

describe('Unlinked mentions', () => {
  const answers = (
    mentions: () => unknown = () => ({ pages: [notesGroup], more: false }),
  ): Record<string, Answer> => ({
    'backlinks.list': () => ({ pages: [], total: 0 }),
    'backlinks.mentions': mentions,
    'backlinks.link': () => ({
      undoId: '00000000-0000-4000-8000-0000000000ff',
    }),
    'backlinks.undoLink': () => ({ undone: true }),
  });

  it('is folded until opened, and remembers that', async () => {
    const { backlinks, settle, toggle, calls, section } = setup(answers());
    await backlinks.load();
    await settle();
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    expect(calls.some((call) => call.method === 'backlinks.mentions')).toBe(
      false,
    );

    toggle().click();
    await settle();
    expect(localStorage.getItem(MENTIONS_OPEN_KEY)).toBe('open');
    expect(toggle().textContent).toBe('Unlinked mentions 1');
    const passages = [
      ...section.querySelectorAll('#unlinked-mentions .backlink-passage'),
    ];
    expect(passages.map((p) => p.textContent)).toEqual([
      'Combat is fun.',
      'combat is fun.',
    ]);
  });

  it('says when nothing names the page, and when looking failed', async () => {
    localStorage.setItem(MENTIONS_OPEN_KEY, 'open');
    let fail = true;
    const { backlinks, settle, section } = setup(
      answers(() => {
        if (fail) throw new Error('Host went away');
        return { pages: [], more: false };
      }),
    );
    await backlinks.load();
    await settle();
    const note = () =>
      section.querySelector('#unlinked-mentions .backlinks-note')!;
    expect(note().textContent).toBe('Couldn’t look for mentions. Try again');
    fail = false;
    note().querySelector('button')!.click();
    await settle();
    expect(note().textContent).toBe(
      'No other page names this one without linking it.',
    );
  });

  it('links a mention, offers Undo, and keeps the keyboard in the list', async () => {
    localStorage.setItem(MENTIONS_OPEN_KEY, 'open');
    let linked = false;
    const { backlinks, settle, section, calls, notices } = setup(
      answers(() => ({
        pages: [
          linked
            ? { ...notesGroup, passages: [mention(0, 'combat')] }
            : notesGroup,
        ],
        more: false,
      })),
    );
    await backlinks.load();
    await settle();
    const links = () => [
      ...section.querySelectorAll<HTMLButtonElement>('.backlink-link'),
    ];
    expect(links().map((b) => b.getAttribute('aria-label'))).toEqual([
      'Link the mention in Notes',
      'Link the mention in Notes',
    ]);
    const first = links()[0]!;
    first.focus();
    linked = true;
    first.click();
    expect(first.textContent).toBe('Linking…');
    expect(links()[1]!.getAttribute('aria-disabled')).toBe('true');
    await settle();
    await settle();
    expect(
      calls.find((call) => call.method === 'backlinks.link')?.params,
    ).toEqual({
      id: PAGE,
      sourceId: NOTES,
      at: 0,
    });
    expect(notices.at(-1)?.text).toBe('Linked the mention in Notes.');
    // The mention left; the keyboard is on the one now in its place.
    expect(links()).toHaveLength(1);
    expect(document.activeElement).toBe(links()[0]);

    // Ctrl+Z in the list takes it back.
    section.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }),
    );
    await settle();
    expect(calls.at(-3)?.method).toBe('backlinks.undoLink');
    expect(notices.at(-1)?.text).toBe('Link undone.');
  });

  it('looks again when another page’s text or this title changes', async () => {
    localStorage.setItem(MENTIONS_OPEN_KEY, 'open');
    const { backlinks, settle, calls, send, shell } = setup(answers());
    await backlinks.load();
    await settle();
    const looks = () =>
      calls.filter((call) => call.method === 'backlinks.mentions').length;
    expect(looks()).toBe(1);
    send({ type: 'event', event: 'pages.edited', data: { ids: [PAGE] } });
    await settle();
    expect(looks()).toBe(1);
    send({ type: 'event', event: 'pages.edited', data: { ids: [NOTES] } });
    await settle();
    expect(looks()).toBe(2);
    shell.pagesById.set(PAGE, { title: 'Combat system' });
    send({
      type: 'event',
      event: 'pages.changed',
      data: { version: 1, changed: [], removed: [] },
    } as unknown as HostEvent);
    await new Promise((resolve) => requestAnimationFrame(resolve));
    await settle();
    expect(looks()).toBe(3);
  });

  it('opens from Ctrl+K', async () => {
    const { backlinks, settle, toggle, shell } = setup(answers());
    await backlinks.load();
    await settle();
    expect(shell.commands.run('page.unlinkedMentions')).toBe(true);
    await settle();
    expect(toggle().getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(toggle());
  });
});
