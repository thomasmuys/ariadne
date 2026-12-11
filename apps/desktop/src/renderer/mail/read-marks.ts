import type { MailSummary } from '@ariadne/contracts';

/** One mark; `confirm` and `drop` take it, so a newer mark is never touched. */
export interface Mark {
  seen: boolean;
  /** The list request the host's answer to the change came before; pending is Infinity. */
  after: number;
}

/**
 * Messages opened or marked unread in this window, shown so over list
 * answers that may predate the change. A mark lasts until a list asked for
 * after the host took the change arrives: from then on the host's list is
 * the truth, so a read or unread from another mail app at a later check
 * shows.
 */
export class ReadMarks {
  readonly #marks = new Map<number, Mark>();

  /** Marked here; `after` is the list request's `order` once the host took it. */
  set(id: number, seen: boolean, after = Infinity): Mark {
    const mark = { seen, after };
    this.#marks.set(id, mark);
    return mark;
  }

  /** The host took the change: lists asked for after `after` show it. */
  confirm(mark: Mark, after: number): void {
    mark.after = after;
  }

  /** The change failed: the host's list stands, unless marked again since. */
  drop(id: number, mark: Mark): void {
    if (this.#marks.get(id) === mark) this.#marks.delete(id);
  }

  /**
   * `messages` as answered to list request `at`, with the marks it may
   * lack. Marks this answer already reflects are forgotten, so call it only
   * with the answer the view shows.
   */
  apply<T extends MailSummary>(messages: T[], at: number): T[] {
    for (const [id, mark] of this.#marks)
      if (at > mark.after) this.#marks.delete(id);
    return messages.map((message) => {
      const mark = this.#marks.get(message.id);
      return mark && mark.seen !== message.seen
        ? { ...message, seen: mark.seen }
        : message;
    });
  }
}
