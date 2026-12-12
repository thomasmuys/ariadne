// @vitest-environment happy-dom
import type { DatabaseViewSettings } from '@ariadne/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import {
  COOKING,
  FIRST_VIEW,
  NEW,
  setup,
  SOUP,
  STAGE,
  STEW,
  TRIED,
} from '../table/table-test-setup.ts';

/* A database's rows as a board, list or gallery (#909), in a window. */

afterEach(() => {
  localStorage.clear();
});

async function showing(change: Partial<DatabaseViewSettings>) {
  const t = setup();
  await t.settle();
  t.views.changeElsewhere(FIRST_VIEW, change);
  await t.settle();
  const cards = t.section.querySelector<HTMLElement>('.db-cards')!;
  const card = (row: string) =>
    cards.querySelector<HTMLButtonElement>(
      `.db-card[data-row="${row}"] .db-card-open`,
    )!;
  const columns = () =>
    [...cards.querySelectorAll('.db-column')].map((column) => [
      column.querySelector('.db-group-fold')?.getAttribute('aria-label'),
      [...column.querySelectorAll('.db-card-title')].map((c) => c.textContent),
    ]);
  const sets = () =>
    t.calls
      .filter((c) => c.method === 'databases.setValue')
      .map((c) => [c.params.rowId, c.params.propertyId, c.params.value]);
  const lastSettings = () =>
    t.calls.filter((c) => c.method === 'databases.updateView').at(-1)?.params
      .settings as DatabaseViewSettings | undefined;
  return { ...t, cards, card, columns, sets, lastSettings };
}

describe('database board', () => {
  it('shows a column per option, cards with their shown values', async () => {
    const t = await showing({ layout: 'board', groupBy: STAGE });
    expect(t.section.querySelector('.db-grid')?.hasAttribute('hidden')).toBe(
      true,
    );
    expect(t.columns()).toEqual([
      ['No Stage, 1 row', ['Stew']],
      ['Cooking, 1 row', ['Soup']],
    ]);
    const soup = t.card(SOUP).closest('.db-card')!;
    expect(soup.querySelector('.page-icon')?.textContent).toBe('🍲');
    // Stage shows as the column; Minutes as a value, with its name.
    expect(
      [...soup.querySelectorAll('.db-card-value')].map((v) =>
        v.getAttribute('title'),
      ),
    ).toEqual(['Stage: Cooking', 'Minutes: 25']);
    expect(t.errors).toEqual([]);
  });

  it('moves a card to the next column with Alt and an arrow, with Undo', async () => {
    const t = await showing({ layout: 'board', groupBy: STAGE });
    const stew = t.card(STEW);
    stew.focus();
    t.key(stew, 'ArrowRight', { altKey: true });
    expect(t.sets()).toEqual([[STEW, STAGE, COOKING]]);
    await t.settle();
    expect(t.columns()).toEqual([
      ['No Stage, 0 rows', []],
      ['Cooking, 2 rows', ['Soup', 'Stew']],
    ]);
    // The keyboard follows the card into its new column.
    expect(document.activeElement).toBe(t.card(STEW));
    const notice = t.notices.at(-1);
    expect(notice?.text).toBe('Moved “Stew” to Cooking.');
    notice?.action?.run();
    expect(t.sets().at(-1)).toEqual([STEW, STAGE, null]);
  });

  it('keeps a focused card through a redraw that changes nothing on it', async () => {
    const t = await showing({ layout: 'board', groupBy: STAGE });
    const stew = t.card(STEW);
    stew.focus();
    t.views.changeElsewhere(FIRST_VIEW, { cardSize: 'large' });
    await t.settle();
    expect(t.card(STEW)).toBe(stew);
    expect(document.activeElement).toBe(stew);
  });

  it('goes card to card with the arrows', async () => {
    const t = await showing({ layout: 'board', groupBy: STAGE });
    t.card(STEW).focus();
    t.key(t.card(STEW), 'ArrowRight');
    expect(document.activeElement).toBe(t.card(SOUP));
    t.key(t.card(SOUP), 'ArrowLeft');
    expect(document.activeElement).toBe(t.card(STEW));
  });

  it('moves a card from its menu, which Ctrl+K opens too', async () => {
    const t = await showing({ layout: 'board', groupBy: STAGE });
    t.card(SOUP).focus();
    expect(t.can('database.moveCardToGroup')).toBe(true);
    t.shell.commands.run('database.moveCardToGroup');
    const menu = document.querySelector('.db-card-menu')!;
    const items = [...menu.querySelectorAll('[role="menuitem"]')];
    expect(items.map((item) => item.textContent)).toEqual([
      'Open as page',
      'Open beside the view',
      'No Stage',
      'Delete',
    ]);
    (items[2] as HTMLElement).click();
    expect(t.sets()).toEqual([[SOUP, STAGE, null]]);
  });

  it('folds a column and keeps it in the view', async () => {
    const t = await showing({ layout: 'board', groupBy: STAGE });
    t.cards.querySelector<HTMLButtonElement>('.db-group-fold')?.click();
    expect(t.lastSettings()?.folded).toEqual([`${STAGE}:`]);
    await t.settle();
    const fold = t.cards.querySelector('.db-group-fold')!;
    expect(fold.getAttribute('aria-expanded')).toBe('false');
    expect(t.columns()[0]).toEqual(['No Stage, 1 row', []]);
  });

  it('moves a column with Alt and an arrow on its head', async () => {
    const t = await showing({ layout: 'board', groupBy: STAGE });
    const head = t.cards.querySelector<HTMLButtonElement>('.db-group-fold')!;
    t.key(head, 'ArrowRight', { altKey: true });
    expect(t.lastSettings()?.groupOrder).toEqual({ [STAGE]: [COOKING, ''] });
  });

  it('adds a row to a column from its +, holding the column’s option', async () => {
    const t = await showing({ layout: 'board', groupBy: STAGE });
    const plus = t.cards.querySelectorAll<HTMLButtonElement>('.db-group-add');
    expect(plus[1]?.getAttribute('aria-label')).toBe('New row in Cooking');
    plus[1]?.click();
    await t.settle();
    expect(t.sets()).toEqual([[NEW, STAGE, COOKING]]);
  });

  it('splits columns into lanes by a second property', async () => {
    const t = await showing({
      layout: 'board',
      groupBy: STAGE,
      subGroupBy: TRIED,
    });
    const lanes = [...t.cards.querySelectorAll('.db-lane')].map((lane) =>
      lane.querySelector('.db-group-fold')?.getAttribute('aria-label'),
    );
    expect(lanes).toEqual(['Not ticked, 2 rows', 'Ticked, 0 rows']);
  });
});

describe('database list and gallery', () => {
  it('lists rows under a head per group; Space peeks and Enter opens', async () => {
    const t = await showing({ layout: 'list', groupBy: STAGE });
    const items = [...t.cards.querySelectorAll('.db-list > li')].map(
      (li) => li.textContent,
    );
    expect(items[0]).toContain('No Stage');
    expect(items[1]).toContain('Stew');
    expect(items[2]).toContain('Cooking');
    t.card(STEW).focus();
    t.key(t.card(STEW), 'ArrowDown');
    expect(document.activeElement).toBe(t.card(SOUP));
    t.key(t.card(SOUP), ' ');
    expect(document.querySelector('#row-peek')?.hasAttribute('hidden')).toBe(
      false,
    );
    t.card(SOUP).dispatchEvent(new MouseEvent('click', { detail: 0 }));
    expect(t.opened).toContain(SOUP);
  });

  it('shows a gallery with each row’s first image as its cover', async () => {
    const t = await showing({ layout: 'gallery' });
    await new Promise((resolve) => requestAnimationFrame(resolve));
    await t.settle();
    const covers = t.calls.filter((c) => c.method === 'databases.covers');
    expect(covers).toHaveLength(1);
    const soup = t.card(SOUP).closest('.db-card');
    expect(soup?.querySelector('.db-card-cover img')?.getAttribute('src')).toBe(
      'ariadne-file://files/soup',
    );
    const stew = t.card(STEW).closest('.db-card');
    expect(
      stew?.querySelector('.db-card-cover')?.getAttribute('data-empty'),
    ).toBe('true');
  });

  it('says so when no rows match the filters', async () => {
    const t = await showing({
      layout: 'list',
      filter: {
        join: 'and',
        items: [{ property: STAGE, operator: 'is_empty' }],
      },
    });
    t.views.changeElsewhere(FIRST_VIEW, {
      filter: {
        join: 'and',
        items: [{ property: 'title', operator: 'is', value: 'Nothing' }],
      },
    });
    await t.settle();
    expect(t.cards.querySelector('.db-cards-empty')?.textContent).toBe(
      'No rows match the filters or search.',
    );
  });
});
