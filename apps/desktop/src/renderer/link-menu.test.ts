// @vitest-environment happy-dom
import type { Conversation, Page } from '@ariadne/contracts';
import type { LinkQuery } from '@ariadne/editor';
import { describe, expect, it, vi } from 'vitest';
import { createLinkMenu, linkChoices, matchItems } from './link-menu.ts';

let n = 0;
function page(title: string, updatedAt = '2026-01-01T00:00:00.000Z'): Page {
  n += 1;
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    parentId: null,
    title,
    position: n,
    isTemplate: false,
    icon: '',
    projectId: null,
    updatedAt,
  };
}

const titles = (list: Page[]) => list.map((p) => p.title);

describe('matchItems', () => {
  const pages = [
    page('Combat', '2026-01-01T00:00:00.000Z'),
    page('Boss combat', '2026-01-03T00:00:00.000Z'),
    page('Incombat notes', '2026-01-04T00:00:00.000Z'),
    page('Levels', '2026-01-02T00:00:00.000Z'),
  ];

  it('ranks title starts, then word starts, then any match', () => {
    expect(titles(matchItems(pages, 'com'))).toEqual([
      'Combat',
      'Boss combat',
      'Incombat notes',
    ]);
  });

  it('lists recent pages for an empty query and leaves out one page', () => {
    expect(titles(matchItems(pages, ' ', pages[2]!.id))).toEqual([
      'Boss combat',
      'Levels',
      'Combat',
    ]);
  });
});

describe('linkChoices', () => {
  const pages = [page('Combat')];

  it('offers a new page for a title that does not exist yet', () => {
    expect(linkChoices(pages, 'Comb ')).toEqual([
      { kind: 'page', page: pages[0] },
      { kind: 'create', title: 'Comb' },
    ]);
    expect(linkChoices(pages, 'combat')).toEqual([
      { kind: 'page', page: pages[0] },
    ]);
    expect(linkChoices(pages, '')).toEqual([{ kind: 'page', page: pages[0] }]);
  });
});

describe('linkChoices with conversations', () => {
  const conversation = (title: string, updatedAt: string): Conversation => ({
    id: crypto.randomUUID(),
    title,
    status: 'idle',
    ai: null,
    createdAt: updatedAt,
    updatedAt,
  });

  it('ranks conversations with pages by title, then by how recent', () => {
    const pages = [page('Combat', '2026-01-01T00:00:00.000Z')];
    const chat = conversation('Combat ideas', '2026-01-05T00:00:00.000Z');
    const other = conversation('Boss combat', '2026-01-06T00:00:00.000Z');
    expect(linkChoices(pages, 'comb', undefined, [other, chat])).toEqual([
      { kind: 'conversation', conversation: chat },
      { kind: 'page', page: pages[0] },
      { kind: 'conversation', conversation: other },
      { kind: 'create', title: 'comb' },
    ]);
  });
});

describe('createLinkMenu', () => {
  const pages = [
    page('Alpha', '2026-01-02T00:00:00.000Z'),
    { ...page('Beta', '2026-01-01T00:00:00.000Z'), icon: '🎮' },
  ];
  const query = (text: string): LinkQuery => ({
    query: text,
    range: { from: 1, to: 3 + text.length },
    rect: { left: 10, top: 10, bottom: 30 },
  });

  function setup() {
    const root = document.createElement('ul');
    document.body.append(root);
    const choose = vi.fn();
    const menu = createLinkMenu({
      root,
      pages: () => pages,
      conversations: () => [],
      currentId: () => undefined,
      choose,
    });
    return { root, choose, menu };
  }
  const key = (name: string) => new KeyboardEvent('keydown', { key: name });

  it('moves with arrows and links the chosen page on Enter', () => {
    const { root, choose, menu } = setup();
    menu.onQuery(query(''));
    expect(root.hidden).toBe(false);
    // A page's icon comes before its title.
    expect(root.textContent).toBe('Alpha🎮 Beta');
    expect(menu.onKey(key('ArrowDown'))).toBe(true);
    expect(menu.onKey(key('Enter'))).toBe(true);
    expect(choose).toHaveBeenCalledWith(
      { kind: 'page', page: pages[1] },
      query(''),
    );
    expect(root.hidden).toBe(true);
    // Closed: keys go back to the editor.
    expect(menu.onKey(key('Enter'))).toBe(false);
  });

  it('links on a click and offers to create a page', () => {
    const { root, choose, menu } = setup();
    menu.onQuery(query('Gam'));
    const items = root.querySelectorAll('li');
    expect(items[0]?.textContent).toBe('New page “Gam”');
    items[0]!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(choose).toHaveBeenCalledWith(
      { kind: 'create', title: 'Gam' },
      query('Gam'),
    );
  });

  it('starts at the top again when the query changes, and hides', () => {
    const { root, menu } = setup();
    menu.onQuery(query(''));
    menu.onKey(key('ArrowDown'));
    menu.onQuery(query('a'));
    expect(root.querySelector('[aria-selected="true"]')?.textContent).toBe(
      'Alpha',
    );
    menu.onQuery(undefined);
    expect(root.hidden).toBe(true);
    expect(root.children).toHaveLength(0);
  });
});
