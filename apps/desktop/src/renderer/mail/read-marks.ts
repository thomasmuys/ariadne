import type { MailSummary } from '@ariadne/contracts';

interface Mark {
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

  /** Marked here; `after` is the list sequence once the host took it. */
  set(id: number, seen: boolean, after = Infinity): void {
    this.#marks.set(id, { seen, after });
  }

  /** The host took the change: lists asked for after `after` show it. */
  confirm(id: number, after: number): void {
    const mark = this.#marks.get(id);
    if (mark) mark.after = after;
  }

  /** The change failed: the host's list stands. */
  drop(id: number): void {
    this.#marks.delete(id);
  }

  /** `messages` as answered to list request `at`, with the marks it may lack. */
  apply(messages: MailSummary[], at: number): MailSummary[] {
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
