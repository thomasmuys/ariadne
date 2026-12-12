import type { DatabaseLayout } from '@ariadne/contracts';
import type { CardRef } from './card.ts';
import { ONE_LANE, type CardGroup, type CardGroups } from './card-groups.ts';

/*
 * Where the arrow keys go from a card (#909), worked out from the groups
 * rather than the cards drawn, since a long column draws only some. On the
 * board, Up and Down stay in the column and Left and Right go to the card
 * at the same height in the next column that has any; in a list, Up and
 * Down go through every section; in the gallery, all four go through the
 * grid. Folded groups are passed over.
 */

export type Way = 'up' | 'down' | 'left' | 'right';

const WAYS: Partial<Record<string, Way>> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  j: 'down',
  k: 'up',
};

/** The way a key goes, if it is an arrow (or J and K, as in the table). */
export const wayOf = (key: string): Way | undefined => WAYS[key];

/** The columns of the lane `ref` is in. */
function columnsOf(groups: CardGroups, lane: string): CardGroup[] {
  if (!groups.lanes) return groups.groups;
  return groups.lanes.find((l) => l.key === lane)?.columns ?? [];
}

function onBoard(groups: CardGroups, ref: CardRef, way: Way) {
  const columns = columnsOf(groups, ref.lane).filter((c) => !c.folded);
  const column = columns.findIndex((c) => c.key === ref.group);
  const rows = columns[column]?.rows ?? [];
  const index = rows.findIndex((r) => r.id === ref.row);
  if (column < 0 || index < 0) return undefined;
  const at = (group: CardGroup, row: number): CardRef | undefined => {
    const target = group.rows[Math.min(row, group.rows.length - 1)];
    return target && { row: target.id, group: group.key, lane: ref.lane };
  };
  const self = columns[column];
  if (!self) return undefined;
  if (way === 'up') return index > 0 ? at(self, index - 1) : undefined;
  if (way === 'down') {
    return index + 1 < rows.length ? at(self, index + 1) : undefined;
  }
  const step = way === 'left' ? -1 : 1;
  for (let c = column + step; c >= 0 && c < columns.length; c += step) {
    const next = columns[c];
    if (next && next.rows.length > 0) return at(next, index);
  }
  return undefined;
}

/** Every card in reading order: sections in turn, folded ones left out. */
function inOrder(groups: CardGroups): CardRef[] {
  return groups.groups.flatMap((group) =>
    group.folded
      ? []
      : group.rows.map((row) => ({
          row: row.id,
          group: group.key,
          lane: ONE_LANE,
        })),
  );
}

/** How the cards are laid out: `across` is how many a gallery row holds. */
export interface CardShape {
  layout: DatabaseLayout;
  across: number;
}

/** The card the arrow `way` goes to from `ref`, or undefined at an edge. */
export function cardTowards(
  groups: CardGroups,
  ref: CardRef,
  way: Way,
  { layout, across }: CardShape,
): CardRef | undefined {
  if (layout === 'board') return onBoard(groups, ref, way);
  const all = inOrder(groups);
  const at = all.findIndex(
    (card) => card.row === ref.row && card.group === ref.group,
  );
  if (at < 0) return undefined;
  const step =
    layout === 'gallery'
      ? { up: -across, down: across, left: -1, right: 1 }[way]
      : { up: -1, down: 1, left: 0, right: 0 }[way];
  return step === 0 ? undefined : all[at + step];
}
