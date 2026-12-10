import type { Calendar } from '@ariadne/contracts';
import type { WebAnswer, WebFetcher } from '../web-fetch.ts';
import { NotACalendar, parseCalendar } from './ics.ts';
import type { CalendarStore } from './store.ts';

/** The largest feed read: years of a busy work calendar fit well within. */
export const MAX_FEED_BYTES = 8 * 1024 * 1024;
const TIMEOUT_MS = 30_000;
const DAY_MS = 86_400_000;
/** Occurrences kept from this long ago, for looking back a few months. */
const KEEP_BEFORE_MS = 120 * DAY_MS;
/** And this far ahead. */
const KEEP_AFTER_MS = 400 * DAY_MS;

export interface CalendarSyncOptions {
  store: CalendarStore;
  web: Pick<WebFetcher, 'get'>;
  /** Called after a fetch changed a calendar or its events. */
  onChange: () => void;
  now?: () => Date;
}

/**
 * Fetches calendars by their links and keeps their events in the store,
 * one fetch per calendar at a time.
 */
export class CalendarSync {
  readonly #store: CalendarStore;
  readonly #web: Pick<WebFetcher, 'get'>;
  readonly #onChange: () => void;
  readonly #now: () => Date;
  readonly #running = new Map<string, Promise<void>>();

  constructor({
    store,
    web,
    onChange,
    now = () => new Date(),
  }: CalendarSyncOptions) {
    this.#store = store;
    this.#web = web;
    this.#onChange = onChange;
    this.#now = now;
  }

  /** Fetches one calendar, or joins the fetch already running for it. */
  sync(id: string): Promise<void> {
    const running = this.#running.get(id);
    if (running) return running;
    const work = this.#fetch(id).finally(() => this.#running.delete(id));
    this.#running.set(id, work);
    return work;
  }

  /**
   * Fetches one calendar whose link just changed: after any fetch of its
   * old link, whose answer no longer counts.
   */
  async syncNewLink(id: string): Promise<void> {
    await this.#running.get(id);
    await this.sync(id);
  }

  /** Fetches every calendar; resolves when all are done. */
  async syncAll(): Promise<Calendar[]> {
    await Promise.all(this.#store.links().map(({ id }) => this.sync(id)));
    return this.#store.list();
  }

  /**
   * Fetches every calendar `firstMs` after start, then every `everyMs`.
   * Returns a stop function.
   */
  every({
    firstMs,
    everyMs,
  }: {
    firstMs: number;
    everyMs: number;
  }): () => void {
    const fetchAll = () => void this.syncAll();
    let timer = setTimeout(function tick() {
      fetchAll();
      timer = setTimeout(tick, everyMs);
    }, firstMs);
    return () => clearTimeout(timer);
  }

  /** Waits for fetches in flight, so none writes after the database closes. */
  async close(): Promise<void> {
    await Promise.allSettled(this.#running.values());
  }

  async #fetch(id: string): Promise<void> {
    const linkOf = () => this.#store.links().find((l) => l.id === id)?.url;
    const url = linkOf();
    if (url === undefined) return;
    let save: () => void;
    let problem: string | undefined;
    try {
      const answer = await this.#web.get(url, {
        accept: 'text/calendar, */*;q=0.5',
        // Servers label feeds all sorts of ways; the reader judges the body.
        wanted: /(?:)/,
        maxBytes: MAX_FEED_BYTES,
        timeoutMs: TIMEOUT_MS,
      });
      if (!answer.ok) {
        const refused = refusalText(answer);
        problem = refused;
        save = () => this.#store.saveProblem(id, refused);
      } else {
        const now = this.#now().getTime();
        const parsed = await parseCalendar(
          new TextDecoder().decode(answer.body),
          {
            from: new Date(now - KEEP_BEFORE_MS),
            to: new Date(now + KEEP_AFTER_MS),
          },
        );
        save = () => this.#store.saveFetch(id, parsed);
      }
    } catch (error) {
      const failed = failureText(error);
      problem = failed;
      save = () => this.#store.saveProblem(id, failed);
    }
    // The user gave it another link meanwhile: this answer no longer counts.
    if (linkOf() !== url) return;
    if (problem !== undefined)
      console.warn('[calendars] could not update a calendar', {
        calendar: id,
        problem,
      });
    save();
    this.#onChange();
  }
}

/** What a refused answer means for the user. */
function refusalText(answer: Exclude<WebAnswer, { ok: true }>): string {
  switch (answer.refused) {
    case 'status':
      if (answer.status === 401 || answer.status === 403)
        return `The calendar site refused the link (${answer.status}). It may have been reset: copy the link again.`;
      if (answer.status === 404 || answer.status === 410)
        return `There is no calendar at this link any more (${answer.status}).`;
      return `The calendar site answered with an error (${answer.status}). Ariadne tries again later.`;
    case 'size':
      return `The calendar is larger than ${MAX_FEED_BYTES / 1024 / 1024} MB.`;
    case 'type':
    case 'redirects':
      return 'The link did not return a calendar.';
  }
}

/** What a failed fetch means for the user. The link itself stays out of it. */
function failureText(error: unknown): string {
  if (error instanceof NotACalendar) return error.message;
  const code = (error as { code?: unknown } | null)?.code;
  if (code === 'EACCES')
    return 'Ariadne only fetches calendars from the internet, not from this computer or network.';
  // An aborted request fails with AbortError, its cause the TimeoutError.
  if (error instanceof Error && /^(Timeout|Abort)Error$/.test(error.name))
    return 'The calendar site did not answer in time. Ariadne tries again later.';
  return 'Could not reach the calendar site. Ariadne tries again later.';
}
