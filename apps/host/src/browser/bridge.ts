import type {
  BrowserAnswer,
  BrowserRequest,
  HostEvent,
} from '@ariadne/contracts';

/** How long the app may take to answer; opening waits for the page to load. */
const ANSWER_TIMEOUT_MS: Record<BrowserRequest['kind'], number> = {
  list: 10_000,
  open: 30_000,
  read: 20_000,
  close: 10_000,
  mute: 10_000,
};

/** The answer each request expects, besides an error. */
const EXPECTED: Record<BrowserRequest['kind'], BrowserAnswer['kind']> = {
  list: 'tabs',
  open: 'tab',
  read: 'text',
  close: 'closed',
  mute: 'tab',
};

/** What agents' tools ask of the app's browser. */
export interface BrowserTabs {
  /** Never rejects: anything that goes wrong is an `error` answer. */
  request(request: BrowserRequest): Promise<BrowserAnswer>;
}

interface Waiting<C> {
  connection: C;
  expected: BrowserAnswer['kind'];
  settle(answer: BrowserAnswer): void;
}

const failed = (message: string): BrowserAnswer => ({
  kind: 'error',
  message,
});

/**
 * Passes agents' requests for web tabs to the desktop app that serves the
 * browser, and its answers back. The tabs live in the app, so without one
 * connected agents hear that the browser is not available.
 */
export class BrowserBridge<C> implements BrowserTabs {
  readonly #send: (connection: C, event: HostEvent) => void;
  readonly #timeouts: Record<BrowserRequest['kind'], number>;
  readonly #waiting = new Map<string, Waiting<C>>();
  #server: C | undefined;
  #nextId = 1;

  constructor(
    send: (connection: C, event: HostEvent) => void,
    timeouts = ANSWER_TIMEOUT_MS,
  ) {
    this.#send = send;
    this.#timeouts = timeouts;
  }

  /** `connection` serves the browser from now on. */
  serve(connection: C): void {
    this.#server = connection;
  }

  /** `connection` closed: what it was asked gets no answer. */
  drop(connection: C): void {
    if (this.#server === connection) this.#server = undefined;
    for (const waiting of [...this.#waiting.values()]) {
      if (waiting.connection === connection) {
        waiting.settle(failed('Ariadne closed before the tab answered.'));
      }
    }
  }

  /** Takes an answer; false when nothing from `connection` waits for it. */
  answer(connection: C, requestId: string, answer: BrowserAnswer): boolean {
    const waiting = this.#waiting.get(requestId);
    if (waiting?.connection !== connection) return false;
    waiting.settle(
      answer.kind === 'error' || answer.kind === waiting.expected
        ? answer
        : failed('Ariadne gave an answer of the wrong kind.'),
    );
    return true;
  }

  request(request: BrowserRequest): Promise<BrowserAnswer> {
    const connection = this.#server;
    if (connection === undefined) {
      return Promise.resolve(
        failed(
          "Ariadne's browser is not available: the desktop app is not open. Ask the user to open it.",
        ),
      );
    }
    const requestId = `browser-${this.#nextId++}`;
    return new Promise((resolve) => {
      const timer = setTimeout(
        () => settle(failed('Ariadne did not answer in time.')),
        this.#timeouts[request.kind],
      );
      const settle = (answer: BrowserAnswer) => {
        clearTimeout(timer);
        this.#waiting.delete(requestId);
        resolve(answer);
      };
      this.#waiting.set(requestId, {
        connection,
        expected: EXPECTED[request.kind],
        settle,
      });
      this.#send(connection, {
        type: 'event',
        event: 'browser.request',
        data: { requestId, request },
      });
    });
  }
}
