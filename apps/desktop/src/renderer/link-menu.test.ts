// @vitest-environment happy-dom
import type { Conversation, Page } from '@ariadne/contracts';
import type { LinkQuery } from '@ariadne/editor';
import { describe, expect, it, vi } from 'vitest';
import { createLinkMenu, linkChoices, matchItems } from './link-menu.ts';
import type { LinkableMessage } from './mail/mail-links.ts';

let n = 0;
function page(title: string, updatedAt = '2026-01-01T00:00:00.000Z'): Page {
  n += 1;
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    parentId: null,
    title,
    position: n,
    isTemplate: false,
    isDatabase: false,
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
    expect(linkChoices('Comb ', { pages })).toEqual([
      { kind: 'page', page: pages[0] },
      { kind: 'create', title: 'Comb' },
    ]);
    expect(linkChoices('combat', { pages })).toEqual([
      { kind: 'page', page: pages[0] },
    ]);
    expect(linkChoices('', { pages })).toEqual([
      { kind: 'page', page: pages[0] },
    ]);
  });
});

describe('linkChoices with conversations', () => {
  const conversation = (title: string, updatedAt: string): Conversation => ({
    id: crypto.randomUUID(),
    title,
    status: 'idle',
    ai: null,
    projectId: null,
    createdAt: updatedAt,
    updatedAt,
  });

  it('ranks conversations with pages by title, then by how recent', () => {
    const pages = [page('Combat', '2026-01-01T00:00:00.000Z')];
    const chat = conversation('Combat ideas', '2026-01-05T00:00:00.000Z');
    const other = conversation('Boss combat', '2026-01-06T00:00:00.000Z');
    expect(
      linkChoices('comb', { pages, conversations: [other, chat] }),
    ).toEqual([
      { kind: 'conversation', conversation: chat },
      { kind: 'page', page: pages[0] },
      { kind: 'conversation', conversation: other },
      { kind: 'create', title: 'comb' },
    ]);
  });
});

const mailMessage = (
  id: number,
  subject: string,
  from: { name: string; address: string },
  date: string,
): LinkableMessage => ({
  id,
  folder: 'inbox',
  from,
  subject,
  date,
  seen: true,
  triage: null,
  summary: null,
  replied: false,
  messageId: `<m${id}@example.com>`,
});

const lunch = mailMessage(
  1,
  'Lunch on Friday?',
  { name: 'Ann Lee', address: 'ann@example.com' },
  '2026-12-10T09:00:00.000Z',
);

describe('linkChoices with mail', () => {
  const invoice = mailMessage(
    2,
    '',
    { name: '', address: 'billing@shop.example' },
    '2026-12-11T09:00:00.000Z',
  );
  const pages = [page('Annual plan', '2026-01-01T00:00:00.000Z')];

  it('finds messages by subject, then by sender, after pages that match', () => {
    expect(linkChoices('lunch', { pages, mail: [lunch, invoice] })).toEqual([
      { kind: 'mail', message: lunch },
      { kind: 'create', title: 'lunch' },
    ]);
    expect(linkChoices('ann', { pages, mail: [lunch, invoice] })).toEqual([
      { kind: 'page', page: pages[0] },
      { kind: 'mail', message: lunch },
      { kind: 'create', title: 'ann' },
    ]);
    expect(linkChoices('billing', { pages, mail: [lunch, invoice] })).toEqual([
      { kind: 'mail', message: invoice },
      { kind: 'create', title: 'billing' },
    ]);
  });

  it('lists at most three messages, after the pages that match', () => {
    const many = Array.from({ length: 10 }, (_, i) =>
      mailMessage(
        10 + i,
        `Plan ${i}`,
        { name: 'Bo', address: 'bo@example.com' },
        `2026-12-${10 + i}T09:00:00.000Z`,
      ),
    );
    const plans = [page('Plan A', '2026-01-01T00:00:00.000Z')];
    const choices = linkChoices('plan', { pages: plans, mail: many });
    expect(choices.map((c) => c.kind)).toEqual([
      'page',
      'mail',
      'mail',
      'mail',
      'create',
    ]);
  });

  it('lists no mail until something is typed', () => {
    expect(linkChoices(' ', { pages, mail: [lunch, invoice] })).toEqual([
      { kind: 'page', page: pages[0] },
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
      mail: () => [lunch],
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

  it('shows a message with its sender and links it', () => {
    const { root, choose, menu } = setup();
    menu.onQuery(query('lunch'));
    const first = root.querySelector('li')!;
    expect(first.textContent).toBe('Lunch on Friday? Mail from Ann Lee');
    first.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(choose).toHaveBeenCalledWith(
      { kind: 'mail', message: lunch },
      query('lunch'),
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
