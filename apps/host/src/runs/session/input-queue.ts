import type { SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';

/**
 * The messages a run sends Claude Code. It stays open while Claude works, so
 * a reply joins the same session; it ends once every message was answered,
 * which lets Claude Code exit instead of waiting for more.
 */
export class InputQueue implements AsyncIterable<SDKUserMessage> {
  #items: SDKUserMessage[] = [];
  #waiter: ((result: IteratorResult<SDKUserMessage>) => void) | undefined;
  #ended = false;

  get ended(): boolean {
    return this.#ended;
  }

  /** False once ended: the message was not sent. */
  push(message: SDKUserMessage): boolean {
    if (this.#ended) return false;
    const waiter = this.#waiter;
    this.#waiter = undefined;
    if (waiter) waiter({ value: message, done: false });
    else this.#items.push(message);
    return true;
  }

  end(): void {
    this.#ended = true;
    const waiter = this.#waiter;
    this.#waiter = undefined;
    waiter?.({ value: undefined, done: true });
  }

  [Symbol.asyncIterator](): AsyncIterator<SDKUserMessage> {
    return {
      next: () => {
        const item = this.#items.shift();
        if (item) return Promise.resolve({ value: item, done: false });
        if (this.#ended)
          return Promise.resolve({ value: undefined, done: true });
        return new Promise((resolve) => {
          this.#waiter = resolve;
        });
      },
      return: () => {
        this.end();
        return Promise.resolve({ value: undefined, done: true });
      },
    };
  }
}
