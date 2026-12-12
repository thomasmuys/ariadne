import type { DatabaseRow } from '@ariadne/contracts';
import { el } from '../../dom.ts';
import {
  createVirtualList,
  markPosition,
  type VirtualList,
} from '../../virtual-list/virtual-list.ts';
import { cardElement, cardStamp, type CardRef } from './card.ts';
import { ONE_LANE, type CardGroup } from './card-groups.ts';
import { groupHead, headStamp } from './group-head.ts';
import {
  headKey,
  type CardLayout,
  type CardsModel,
  type LayoutHooks,
} from './layout.ts';

/*
 * The board (#909): a column per group, side by side, and a row of the
 * same columns per lane when the view splits them again. Each column draws
 * only the cards in view, and keeps its list (and the heights it measured)
 * across redraws, so nothing moves under the user (PR for #706).
 */

interface Column {
  readonly element: HTMLElement;
  readonly list: HTMLUListElement;
  readonly cards: VirtualList<DatabaseRow>;
  /** What the column shows now, for its cards' places. */
  group: CardGroup;
  /** What its head was drawn with: the same keeps the head, and its focus. */
  headStamp?: string;
}

/**
 * Makes `nodes` the children of `parent`, keeping the first that are
 * already in place, so a redraw doesn't move the one with the keyboard.
 */
function setChildren(parent: HTMLElement, nodes: readonly Node[]) {
  const now = parent.childNodes;
  let same = 0;
  while (same < nodes.length && now[same] === nodes[same]) same += 1;
  if (same === nodes.length && now.length === nodes.length) return;
  while (parent.childNodes.length > same) parent.lastChild?.remove();
  parent.append(...nodes.slice(same));
}

/** A card about the height of a title and a line of values. */
const CARD_HEIGHT = 84;

/** A column of the board, its cards in a virtual list. */
function boardColumn(
  lane: string,
  group: CardGroup,
  hooks: LayoutHooks,
  lookOf: () => CardsModel['look'] | undefined,
): Column {
  const list = el('ul', { className: 'db-column-cards' });
  const section = el('section', { className: 'db-column' });
  const column: Column = {
    element: section,
    list,
    group,
    cards: createVirtualList<DatabaseRow>({
      container: list,
      key: (row) => row.id,
      render: (row, index) => {
        const ref: CardRef = { row: row.id, group: column.group.key, lane };
        const look = lookOf();
        if (!look) return el('li');
        const card = cardElement(row, ref, look, hooks.card);
        return markPosition(card, index, column.group.rows.length);
      },
      spacer: () => el('li'),
      keep: () => {
        const dragged = hooks.drag.dragged;
        return dragged?.kind === 'card' ? [dragged.ref.row] : [];
      },
      rowHeight: CARD_HEIGHT,
      stamp: (row) => {
        const look = lookOf();
        return look ? cardStamp(row, look) : '';
      },
    }),
  };
  hooks.drag.accept(
    section,
    { group: group.key, lane },
    (dragged) => hooks.accepts(dragged, { group: column.group.key, lane }),
    hooks.dropped,
  );
  return column;
}

/** Draws `column`'s head again if what it shows changed. */
function drawHead(
  column: Column,
  lane: string,
  version: number,
  hooks: LayoutHooks,
): void {
  const { group, element: section, list } = column;
  const stamp = headStamp(group, version);
  if (column.headStamp === stamp) return;
  column.headStamp = stamp;
  const head = groupHead(group, headKey(lane, group), hooks.head(lane));
  const title = `db-column-${lane}-${group.key}`;
  head.id = title;
  list.setAttribute('aria-labelledby', title);
  // The list stays where it is: moving it would drop the keyboard.
  if (section.firstElementChild) section.firstElementChild.replaceWith(head);
  else section.append(head, list);
}

/** A lane's area, which takes another lane's head dropped on it. */
function laneArea(key: string, hooks: LayoutHooks): HTMLElement {
  const section = el('section', { className: 'db-lane' });
  const target = { group: key, lane: ONE_LANE };
  hooks.drag.accept(
    section,
    target,
    (dragged) => hooks.accepts(dragged, target),
    hooks.dropped,
  );
  return section;
}

export function createBoardLayout(hooks: LayoutHooks): CardLayout {
  const element = el('div', { className: 'db-board' });
  const columns = new Map<string, Column>();
  let model: CardsModel | undefined;

  function fill(lane: string, group: CardGroup, used: Set<string>) {
    const key = `${lane}|${group.key}`;
    used.add(key);
    let column = columns.get(key);
    if (!column) {
      column = boardColumn(lane, group, hooks, () => model?.look);
      columns.set(key, column);
    }
    column.group = group;
    const { element: section, list } = column;
    section.dataset.folded = String(group.folded);
    list.hidden = group.folded;
    drawHead(column, lane, model?.look.version ?? 0, hooks);
    column.cards.update(group.folded ? [] : group.rows);
    return section;
  }

  /** Each lane's row of columns, kept so its scroll and focus stay. */
  const rows = new Map<string, HTMLElement>();
  const lanes = new Map<string, HTMLElement>();
  const laneHeads = new Map<string, { stamp: string; head: HTMLElement }>();

  /** A lane's head, kept while what it shows is the same. */
  function laneHead(lane: CardGroup): HTMLElement {
    const stamp = headStamp(lane, model?.look.version ?? 0);
    const kept = laneHeads.get(lane.key);
    if (kept?.stamp === stamp) return kept.head;
    const head = groupHead(lane, headKey(ONE_LANE, lane), {
      ...hooks.head(ONE_LANE),
      add: undefined,
    });
    laneHeads.set(lane.key, { stamp, head });
    return head;
  }

  function row(lane: string, groups: CardGroup[], used: Set<string>) {
    let columnsRow = rows.get(lane);
    if (!columnsRow) {
      columnsRow = el('div', { className: 'db-board-columns' });
      rows.set(lane, columnsRow);
    }
    used.add(`row|${lane}`);
    setChildren(
      columnsRow,
      groups.map((g) => fill(lane, g, used)),
    );
    return columnsRow;
  }

  function laneSection(
    lane: CardGroup & { columns: CardGroup[] },
    used: Set<string>,
  ) {
    let section = lanes.get(lane.key);
    if (!section) {
      section = laneArea(lane.key, hooks);
      lanes.set(lane.key, section);
    }
    used.add(`lane|${lane.key}`);
    section.dataset.folded = String(lane.folded);
    setChildren(section, [
      laneHead(lane),
      ...(lane.folded ? [] : [row(lane.key, lane.columns, used)]),
    ]);
    return section;
  }

  return {
    element,
    across: 1,
    draw(next) {
      model = next;
      element.dataset.size = next.settings.cardSize;
      const used = new Set<string>();
      const { lanes: laneGroups, groups } = next.groups;
      setChildren(
        element,
        laneGroups
          ? laneGroups.map((lane) => laneSection(lane, used))
          : [row(ONE_LANE, groups, used)],
      );
      for (const key of rows.keys()) {
        if (!used.has(`row|${key}`)) rows.delete(key);
      }
      for (const key of lanes.keys()) {
        if (used.has(`lane|${key}`)) continue;
        lanes.delete(key);
        laneHeads.delete(key);
      }
      for (const [key, column] of columns) {
        if (used.has(key)) continue;
        column.cards.dispose();
        columns.delete(key);
      }
    },
    reveal(key) {
      const [lane = '', group = ''] = key.split('|');
      if (lane === 'head') {
        return (
          element.querySelector<HTMLElement>(
            `[data-focus-key="${CSS.escape(key)}"]`,
          ) ?? undefined
        );
      }
      const row = key.split('|')[2] ?? '';
      const card = columns.get(`${lane}|${group}`)?.cards.reveal(row);
      return card?.querySelector<HTMLElement>('.db-card-open') ?? undefined;
    },
    dispose() {
      for (const column of columns.values()) column.cards.dispose();
      columns.clear();
    },
  };
}
