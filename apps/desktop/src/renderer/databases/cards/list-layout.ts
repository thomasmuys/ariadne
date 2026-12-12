import type { DatabaseRow } from '@ariadne/contracts';
import { el } from '../../dom.ts';
import {
  createVirtualList,
  markPosition,
} from '../../virtual-list/virtual-list.ts';
import { cardElement, cardKey, cardStamp, type CardRef } from './card.ts';
import { ONE_LANE, type CardGroup } from './card-groups.ts';
import { groupHead, headStamp } from './group-head.ts';
import {
  headKey,
  type CardLayout,
  type CardsModel,
  type LayoutHooks,
} from './layout.ts';

/*
 * The list (#909): one row per database row, its title on the left and
 * the values the view shows after it, under a head per group when the
 * view groups them. One list holds the heads and rows alike and draws only
 * those in view.
 */

type Item =
  | { kind: 'head'; group: CardGroup }
  | { kind: 'row'; row: DatabaseRow; ref: CardRef };

const keyOf = (item: Item): string =>
  item.kind === 'head' ? headKey(ONE_LANE, item.group) : cardKey(item.ref);

/** A row of the list, hairline included. */
const ROW_HEIGHT = 40;

/** The heads and rows to show: a folded group shows its head only. */
function itemsOf(model: CardsModel): Item[] {
  const grouped = model.groups.by !== undefined;
  return model.groups.groups.flatMap((group): Item[] => {
    const rows: Item[] = group.folded
      ? []
      : group.rows.map((row) => ({
          kind: 'row',
          row,
          ref: { row: row.id, group: group.key, lane: ONE_LANE },
        }));
    return grouped ? [{ kind: 'head', group }, ...rows] : rows;
  });
}

export function createListLayout(hooks: LayoutHooks): CardLayout {
  const element = el('ul', { className: 'db-list' });
  let model: CardsModel | undefined;
  let size = 0;

  /** A row or head that takes a card dropped on it into its group. */
  function dropsInto(item: HTMLElement, group: string): HTMLElement {
    const target = { group, lane: ONE_LANE };
    hooks.drag.accept(
      item,
      target,
      (dragged) => hooks.accepts(dragged, target),
      hooks.dropped,
    );
    return item;
  }

  const list = createVirtualList<Item>({
    container: element,
    key: keyOf,
    render: (item, index) => {
      if (item.kind === 'head') {
        const head = groupHead(
          item.group,
          headKey(ONE_LANE, item.group),
          hooks.head(ONE_LANE),
        );
        const li = el('li', { className: 'db-list-head' }, head);
        return dropsInto(li, item.group.key);
      }
      const look = model?.look;
      if (!look) return el('li');
      const card = cardElement(item.row, item.ref, look, hooks.card);
      card.classList.add('db-list-row');
      return dropsInto(markPosition(card, index, size), item.ref.group);
    },
    spacer: () => el('li'),
    keep: () => {
      const dragged = hooks.drag.dragged;
      return dragged?.kind === 'card' ? [cardKey(dragged.ref)] : [];
    },
    rowHeight: ROW_HEIGHT,
    stamp: (item) => {
      if (!model) return '';
      if (item.kind === 'head')
        return headStamp(item.group, model.look.version);
      return cardStamp(item.row, model.look);
    },
  });

  return {
    element,
    across: 1,
    draw(next) {
      model = next;
      const items = itemsOf(next);
      size = items.length;
      list.update(items);
    },
    reveal(key) {
      const item = list.reveal(key);
      if (!item) return undefined;
      return (
        item.querySelector<HTMLElement>('.db-card-open, .db-group-fold') ??
        undefined
      );
    },
    dispose: () => list.dispose(),
  };
}
