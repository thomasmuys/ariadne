// @vitest-environment happy-dom
import {
  Conversation,
  MATCH_END,
  MATCH_START,
  type ConversationSearchHit,
} from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createListPane } from './list-pane.ts';

const conversation = (at: number): Conversation =>
  Conversation.parse({
    id: `00000000-0000-4000-8000-${String(at).padStart(12, '0')}`,
    title: `Conversation ${at}`,
    status: 'idle',
    ai: null,
    projectId: null,
    createdAt: '2026-12-10T09:00:00.000Z',
    updatedAt: '2026-12-10T09:00:00.000Z',
  });

afterEach(() => document.body.replaceChildren());

describe('the list of conversations', () => {
  it('draws only the rows near the view of a long history', () => {
    const area = document.createElement('div');
    const pane = createListPane({
      area,
      api: { call: vi.fn() },
      visible: () => true,
      select: () => {},
    });
    area.append(pane.element);
    document.body.append(area);
    const all = Array.from({ length: 500 }, (_, at) => conversation(at));
    pane.render(all, all[0]!.id);
    const rows = pane.element.querySelectorAll('.chat-item');
    expect(rows[0]!.textContent).toContain('Conversation 0');
    expect(rows.length).toBeGreaterThan(5);
    expect(rows.length).toBeLessThan(200);
    const first = pane.element.querySelector('li')!;
    expect(first.getAttribute('aria-setsize')).toBe('500');
    expect(rows[0]!.getAttribute('aria-current')).toBe('true');
  });
});

const hit = (at: number, snippet = ''): ConversationSearchHit => ({
  id: conversation(at).id,
  title: `Conversation ${at}`,
  snippet,
  messageId: snippet ? at * 10 : null,
  projectId: null,
  updatedAt: '2026-12-10T09:00:00.000Z',
});

/** A list pane over `search`, the host's answer to each search. */
function searchable(
  search: (query: string) => Promise<ConversationSearchHit[]>,
) {
  const area = document.createElement('div');
  const select = vi.fn<(id: string, messageId?: number) => void>();
  const call = vi.fn((_method: string, params: { query: string }) =>
    search(params.query),
  );
  const pane = createListPane({
    area,
    api: { call } as never,
    visible: () => true,
    select,
  });
  area.append(pane.element);
  document.body.append(area);
  pane.render([conversation(1), conversation(2)], undefined);
  const box = pane.element.querySelector<HTMLInputElement>('.chat-find')!;
  const type = (words: string) => {
    box.value = words;
    box.dispatchEvent(new Event('input'));
  };
  const key = (target: HTMLElement, name: string) =>
    target.dispatchEvent(
      new KeyboardEvent('keydown', { key: name, bubbles: true }),
    );
  const text = () =>
    pane.element.querySelector('.chat-list-status')!.textContent;
  const found = () => [
    ...pane.element.querySelectorAll<HTMLElement>('.chat-found .chat-item'),
  ];
  return { pane, box, select, call, type, key, text, found };
}

const rest = () => new Promise((resolve) => setTimeout(resolve, 200));

describe('searching conversations', () => {
  it('shows what the words found, with the line that matched, and opens there', async () => {
    const t = searchable(() =>
      Promise.resolve([hit(2, `a ${MATCH_START}bowline${MATCH_END} knot`)]),
    );
    t.type('bowline');
    expect(t.text()).toBe('Searching…');
    await rest();
    expect(t.call).toHaveBeenCalledWith('conversations.search', {
      query: 'bowline',
      limit: 50,
    });
    expect(t.text()).toBe('1 conversation found');
    const [row] = t.found();
    expect(row!.querySelector('mark')!.textContent).toBe('bowline');
    expect(row!.textContent).toContain('a bowline knot');
    // The whole list hides while the search shows.
    expect(
      t.pane.element.querySelector<HTMLElement>('.chat-list:not(.chat-found)')!
        .hidden,
    ).toBe(true);
    row!.click();
    expect(t.select).toHaveBeenCalledWith(conversation(2).id, 20);
  });

  it('moves with the arrows and clears with Escape', async () => {
    const t = searchable(() => Promise.resolve([hit(1), hit(2, 'x')]));
    t.type('conversation');
    await rest();
    t.key(t.box, 'ArrowDown');
    expect(document.activeElement).toBe(t.found()[0]);
    t.key(t.found()[0]!, 'ArrowDown');
    expect(document.activeElement).toBe(t.found()[1]);
    t.key(t.found()[1]!, 'ArrowUp');
    t.key(t.found()[0]!, 'ArrowUp');
    expect(document.activeElement).toBe(t.box);
    t.key(t.box, 'Escape');
    expect(t.box.value).toBe('');
    expect(t.text()).toBe('');
    expect(t.found()).toEqual([]);
    expect(t.pane.element.querySelectorAll('.chat-item').length).toBe(2);
  });

  it('opens the first found on Enter, for the words as typed', async () => {
    const t = searchable((query) =>
      Promise.resolve(query === 'rope' ? [hit(2, 'rope')] : [hit(1)]),
    );
    t.type('ro');
    await rest();
    t.box.value = 'rope';
    t.key(t.box, 'Enter');
    await rest();
    expect(t.select).toHaveBeenLastCalledWith(conversation(2).id, 20);
  });

  it('says when nothing matches, and offers Try again after a failure', async () => {
    let fail = false;
    const t = searchable(() =>
      fail ? Promise.reject(new Error('Host gone')) : Promise.resolve([]),
    );
    t.type('lanterns');
    await rest();
    expect(t.text()).toBe('No conversation matches “lanterns”.');
    fail = true;
    t.type('lanterns again');
    await rest();
    expect(t.text()).toBe('The search did not work.');
    fail = false;
    t.pane.element
      .querySelector<HTMLButtonElement>('.chat-list-note button')!
      .click();
    await rest();
    expect(t.text()).toBe('No conversation matches “lanterns again”.');
  });

  it('searches again when a conversation changes', async () => {
    const t = searchable(() => Promise.resolve([hit(1, 'x')]));
    t.type('x');
    await rest();
    t.pane.render([conversation(1), conversation(2)], undefined);
    expect(t.call).toHaveBeenCalledTimes(1);
    t.pane.render(
      [
        { ...conversation(1), updatedAt: '2026-12-11T09:00:00.000Z' },
        conversation(2),
      ],
      undefined,
    );
    await rest();
    expect(t.call).toHaveBeenCalledTimes(2);
  });

  it('asks again for a search it dropped on leaving', async () => {
    let answer!: (hits: ConversationSearchHit[]) => void;
    const t = searchable(() => new Promise((resolve) => (answer = resolve)));
    t.type('rope');
    await rest();
    t.pane.leave();
    // The answer comes after the list went: nobody wants it now.
    answer([hit(2, 'rope')]);
    await rest();
    expect(t.text()).toBe('Searching…');
    t.pane.render([conversation(1), conversation(2)], undefined);
    await rest();
    expect(t.call).toHaveBeenCalledTimes(2);
    answer([hit(2, 'rope')]);
    await rest();
    expect(t.found()).toHaveLength(1);
  });
});
