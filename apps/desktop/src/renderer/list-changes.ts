import type { ListChange, ListRows } from '@ariadne/contracts';

/** What came in since the last `take`. */
export type TakenChanges<Row> =
  /** Nothing changed. */
  | undefined
  /** Load the whole list again: a change named no rows, or one was missed. */
  | { reload: true; trash: true }
  | { reload: false; rows: ListRows<Row>; trash: boolean };

/**
 * Gathers a list's change events (`pages.changed`, `tasks.changed`) between
 * redraws, so a view applies the rows they touched instead of loading the
 * whole list again (#703). Each event holds rows as they are now, so
 * applying one again changes nothing.
 */
export class ChangeBuffer<Row extends { id: string }> {
  /** The last version heard, or undefined before the first event. */
  #version: number | undefined;
  #changed = new Map<string, Row>();
  #removed = new Set<string>();
  #reload = false;
  #trash = false;
  #pending = false;

  /** Takes in one change event. */
  add(change: ListChange<Row>): void {
    const missed =
      this.#version !== undefined && change.version !== this.#version + 1;
    this.#version = change.version;
    this.#pending = true;
    this.#trash ||= change.trash;
    if (missed || !change.rows) {
      this.#reload = true;
      return;
    }
    for (const row of change.rows.changed) {
      this.#removed.delete(row.id);
      this.#changed.set(row.id, row);
    }
    for (const id of change.rows.removed) {
      this.#changed.delete(id);
      this.#removed.add(id);
    }
  }

  /** What came in since the last call, merged in order, and forgets it. */
  take(): TakenChanges<Row> {
    if (!this.#pending) return undefined;
    const taken: TakenChanges<Row> = this.#reload
      ? { reload: true, trash: true }
      : {
          reload: false,
          rows: {
            changed: [...this.#changed.values()],
            removed: [...this.#removed],
          },
          trash: this.#trash,
        };
    this.#changed = new Map();
    this.#removed = new Set();
    this.#reload = false;
    this.#trash = false;
    this.#pending = false;
    return taken;
  }
}

/**
 * `list` with `rows` applied: changed rows replace theirs, new ones are
 * added, removed ones leave. With `order`, the result is sorted by it, so
 * a moved row takes its new place.
 */
export function withRows<Row extends { id: string }>(
  list: readonly Row[],
  { changed, removed }: ListRows<Row>,
  order?: (a: Row, b: Row) => number,
): Row[] {
  const byId = new Map(changed.map((row) => [row.id, row]));
  const gone = new Set(removed);
  const kept = list
    .filter((row) => !gone.has(row.id))
    .map((row) => byId.get(row.id) ?? row);
  const known = new Set(list.map((row) => row.id));
  const all = [...kept, ...changed.filter((row) => !known.has(row.id))];
  return order ? all.sort(order) : all;
}

/** True when `rows` hold a row `list` did not: one made or brought back. */
export function addsRows(
  list: readonly { id: string }[],
  { changed }: ListRows<{ id: string }>,
): boolean {
  if (changed.length === 0) return false;
  const known = new Set(list.map((row) => row.id));
  return changed.some((row) => !known.has(row.id));
}

/** Follows one list's change events for a view (`followList`). */
export interface ListFollower<Row> {
  /** Takes in one change event. */
  add(change: ListChange<Row>): void;
  /**
   * Loads the whole list with `load`, with the rows heard while it was on
   * its way applied on top: an answer can reach the window after an event
   * the host sent later, since main passes events on at once and answers
   * after an `await`.
   */
  load(load: () => Promise<Row[]>): Promise<Row[]>;
}

/**
 * Follows a list's change events: gathers them for `delayMs`, then hands
 * what came in to `apply`, so a burst of changes is applied once. It waits
 * from the first event, not the last, so a steady stream of changes (an
 * agent moving tasks) still shows as it goes. While `busy` says so (the
 * view's own change is on its way), it waits on: an event from before that
 * change would undo it on screen until the next one lands.
 */
export function followList<Row extends { id: string }>(
  apply: (taken: NonNullable<TakenChanges<Row>>) => void,
  {
    delayMs = 100,
    busy = () => false,
    order,
  }: {
    delayMs?: number;
    busy?: () => boolean;
    /** The list's order, for rows a load gets on top of its answer. */
    order?: (a: Row, b: Row) => number;
  } = {},
): ListFollower<Row> {
  const changes = new ChangeBuffer<Row>();
  const loads = new Set<ChangeBuffer<Row>>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    if (busy()) {
      timer = setTimeout(flush, delayMs);
      return;
    }
    timer = undefined;
    const taken = changes.take();
    if (taken) apply(taken);
  };
  return {
    add(change) {
      changes.add(change);
      for (const heard of loads) heard.add(change);
      timer ??= setTimeout(flush, delayMs);
    },
    async load(load) {
      const heard = new ChangeBuffer<Row>();
      loads.add(heard);
      try {
        const list = await load();
        const taken = heard.take();
        // A change without rows asks for another load through `apply`.
        return taken && !taken.reload
          ? withRows(list, taken.rows, order)
          : list;
      } finally {
        loads.delete(heard);
      }
    },
  };
}
