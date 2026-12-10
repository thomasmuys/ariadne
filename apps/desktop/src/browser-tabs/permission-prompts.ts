import type {
  PermissionAnswer,
  PermissionKind,
  PermissionPrompt,
  PromptAnswer,
  ShareSource,
} from './site-permissions.ts';

/** Requests one tab may have waiting; more are refused at once. */
export const MAX_WAITING = 20;
/** Times a page's site may be told Not now before it is refused without asking, until the page changes. */
export const MAX_DISMISSALS = 3;

/** A page's request for permissions that the site's answers don't cover yet. */
export interface PermissionRequest {
  origin: string;
  /**
   * What is still to ask, or the answer once the site has one (the user
   * answered an earlier question meanwhile). A share has nothing to
   * remember, so it answers an empty list: always ask.
   */
  check(): boolean | PermissionKind[];
  /** Keeps the user's answer for the site. */
  remember(kinds: PermissionKind[], answer: PermissionAnswer): void;
  /**
   * Ends the request; called once, with whether the page gets what it
   * asked and, for a share, the id of the screen or window picked.
   */
  done(granted: boolean, source?: string): void;
  /** For a request to share the screen: what the user may pick from. */
  share?: ShareSource[];
}

interface Waiting {
  request: PermissionRequest;
  /** The question on the bar, once this request is first in line. */
  prompt?: PermissionPrompt;
}

/**
 * One window's questions to the user, per tab: a tab shows one at a time
 * on its bar, first come first asked, and asks the next once it is
 * answered. Pure, so the order and every way a request ends are tested alone.
 */
export class PermissionPrompts {
  readonly #byTab = new Map<string, Waiting[]>();
  /** How often the user closed each site's bar, per tab, for its page. */
  readonly #dismissed = new Map<string, Map<string, number>>();
  /** Shows a tab's question on its bar, or none. */
  readonly #show: (tab: string, prompt: PermissionPrompt | undefined) => void;
  #nextId = 1;

  constructor(
    show: (tab: string, prompt: PermissionPrompt | undefined) => void,
  ) {
    this.#show = show;
  }

  /** Asks on `tab`'s bar, after any question already there. */
  ask(tab: string, request: PermissionRequest): void {
    const waiting = this.#byTab.get(tab) ?? [];
    const dismissed = this.#dismissed.get(tab)?.get(request.origin) ?? 0;
    // A page that asks again and again after Not now is refused quietly.
    if (waiting.length >= MAX_WAITING || dismissed >= MAX_DISMISSALS) {
      request.done(false);
      return;
    }
    waiting.push({ request });
    this.#byTab.set(tab, waiting);
    if (waiting.length === 1) this.#next(tab);
  }

  /**
   * The user answered question `id` on `tab`'s bar; an older bar's click
   * does nothing. Sharing is allowed only with a `source` it offered.
   */
  answer(tab: string, id: string, answer: PromptAnswer, source?: string): void {
    const waiting = this.#byTab.get(tab);
    const first = waiting?.[0];
    if (!waiting || first?.prompt?.id !== id) return;
    const { request, prompt } = first;
    const picked = prompt.share?.find((offered) => offered.id === source);
    if (prompt.share && answer === 'allow' && !picked) return;
    waiting.shift();
    if (answer === 'dismiss') {
      const counts = this.#dismissed.get(tab) ?? new Map<string, number>();
      counts.set(request.origin, (counts.get(request.origin) ?? 0) + 1);
      this.#dismissed.set(tab, counts);
      // Closing the bar is for the site: its other questions go too.
      const same = waiting.filter((w) => w.request.origin === request.origin);
      this.#byTab.set(
        tab,
        waiting.filter((w) => !same.includes(w)),
      );
      request.done(false);
      for (const other of same) other.request.done(false);
    } else {
      try {
        request.remember(prompt.kinds, answer);
      } finally {
        request.done(answer === 'allow', picked?.id);
      }
    }
    this.#next(tab);
  }

  /** Refuses everything `tab` waits for: it closed or left the page that asked. */
  drop(tab: string): void {
    this.#dismissed.delete(tab);
    const waiting = this.#byTab.get(tab);
    if (!waiting) return;
    this.#byTab.delete(tab);
    for (const { request } of waiting) request.done(false);
    this.#show(tab, undefined);
  }

  /** Refuses everything every tab waits for; the window is closing. */
  dropAll(): void {
    for (const tab of [...this.#byTab.keys()]) this.drop(tab);
  }

  /** Settles what the site's answers now cover, then shows the next question. */
  #next(tab: string): void {
    const waiting = this.#byTab.get(tab) ?? [];
    for (let first = waiting[0]; first; first = waiting[0]) {
      const open = first.request.check();
      if (Array.isArray(open)) {
        const { origin, share } = first.request;
        first.prompt = {
          id: `ask-${this.#nextId++}`,
          origin,
          kinds: open,
          ...(share ? { share } : {}),
        };
        this.#show(tab, first.prompt);
        return;
      }
      waiting.shift();
      first.request.done(open);
    }
    this.#byTab.delete(tab);
    this.#show(tab, undefined);
  }
}
