/**
 * Requests of one kind whose newest answer wins (#802).
 *
 * A view that asks the host for data can get answers out of order: a list
 * asked for before a change may land after the list asked for after it.
 * Each kind of request (the list, the open item, a search) gets its own
 * `latestAnswer()`. Every request takes an `Asked` from `ask()` and applies
 * its answer only while that is not `stale()`: no newer request of the same
 * kind went out, nothing dropped it, and the view is still open. A write to
 * the same list, or closing the view, calls `drop()` so that answers still
 * on their way are ignored. Changes the view is still sending stay its own
 * business: keep them and lay them over whatever answer lands.
 */
export interface Asked {
  /**
   * Grows with every request and every `drop` of this kind, so a larger
   * `order` was asked for, or dropped the others, later.
   */
  readonly order: number;
  /** Whether a newer request or a `drop` came since, or the view closed. */
  stale(): boolean;
}

const always = () => true;

/** One kind of request; see the module comment. */
export interface LatestAnswer {
  /** Sends a new request: every earlier one goes stale. */
  ask(): Asked;
  /** The newest request, to wait on what is already on its way. */
  last(): Asked;
  /** Drops every answer on its way: after a write, or when the view closes. */
  drop(): void;
}

/**
 * One kind of request per key (a task, a folder), each with its newest
 * answer. It remembers every key asked for until `drop()`, so keep keys to
 * things a view has a handful or a few thousand of.
 */
export interface LatestAnswerPer<K> {
  /** Sends a new request for `key`: earlier ones for it go stale. */
  ask(key: K): Asked;
  /** Drops answers on their way for `key`, or for every key when left out. */
  drop(key?: K): void;
}

/**
 * Requests of one kind; `isOpen` says whether the view still wants answers
 * at all (left out, only newer requests and `drop` make one stale).
 */
export function latestAnswer(isOpen: () => boolean = always): LatestAnswer {
  let newest = 0;
  const asked = (order: number): Asked => ({
    order,
    stale: () => order !== newest || !isOpen(),
  });
  return {
    ask: () => asked(++newest),
    last: () => asked(newest),
    drop() {
      newest += 1;
    },
  };
}

/** Requests of one kind per key; see `latestAnswer`. */
export function latestAnswerPer<K>(
  isOpen: () => boolean = always,
): LatestAnswerPer<K> {
  let count = 0;
  /** Requests at or below this were all dropped. */
  let floor = 0;
  const newest = new Map<K, number>();
  return {
    ask(key) {
      count += 1;
      const order = count;
      newest.set(key, order);
      return {
        order,
        stale: () => order <= floor || newest.get(key) !== order || !isOpen(),
      };
    },
    drop(key) {
      if (key === undefined) {
        floor = count;
        newest.clear();
      } else {
        newest.delete(key);
      }
    },
  };
}
