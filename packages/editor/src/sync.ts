import * as Y from 'yjs';

/** Encodes bytes as base64 for JSON transport (works in browsers and Node). */
export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

/** Decodes base64 from the host into bytes. */
export function fromBase64(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Who made an update, when not the user: the assistant (`'ai'`). */
export type UpdateAuthor = 'ai';

/** Documents whose edits right now are the assistant's, not the user's. */
const assisting = new WeakSet<Y.Doc>();

/**
 * Runs `change`, which edits `doc` at once, as the assistant's: a batcher
 * sends those updates on their own, marked `'ai'`, so the page's History
 * names the assistant (a suggestion the user took with Ask AI).
 */
export function asAssistant<T>(doc: Y.Doc, change: () => T): T {
  assisting.add(doc);
  try {
    return change();
  } finally {
    assisting.delete(doc);
  }
}

export interface UpdateBatcherOptions {
  /** How long to wait after the last edit before sending. */
  delayMs?: number;
  /** Updates from this origin (the initial load) are not sent back. */
  remoteOrigin?: unknown;
  /** More origins whose updates came from the host and are not sent back. */
  remoteOrigins?: readonly unknown[];
  /**
   * Largest merged update to send at once, in bytes. Bigger batches are sent
   * as several smaller ones, in order. One edit bigger than this is still
   * sent on its own.
   */
  maxBytes?: number;
  /** Called when a send started by the timer fails. */
  onError?: (error: unknown) => void;
  /** Called when a flush has sent everything and nothing is waiting. */
  onIdle?: () => void;
}

/**
 * Collects a document's local updates and sends them in batches, so typing
 * does not cost one round trip per keystroke.
 */
export class UpdateBatcher {
  #pending: { update: Uint8Array; by: UpdateAuthor | undefined }[] = [];
  #sending = 0;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #inFlight: Promise<void> = Promise.resolve();
  #send: (update: Uint8Array, by?: UpdateAuthor) => Promise<void>;
  #delayMs: number;
  #maxBytes: number;
  #doc: Y.Doc;
  #onUpdate: (update: Uint8Array, origin: unknown) => void;
  #onIdle: (() => void) | undefined;

  constructor(
    doc: Y.Doc,
    /** Sends one merged update; `by` marks the assistant's. */
    send: (update: Uint8Array, by?: UpdateAuthor) => Promise<void>,
    {
      delayMs = 400,
      remoteOrigin,
      remoteOrigins = [],
      maxBytes = 1024 * 1024,
      onError,
      onIdle,
    }: UpdateBatcherOptions = {},
  ) {
    this.#doc = doc;
    this.#send = send;
    this.#delayMs = delayMs;
    this.#maxBytes = maxBytes;
    this.#onIdle = onIdle;
    this.#onUpdate = (update, origin) => {
      if (remoteOrigin !== undefined && origin === remoteOrigin) return;
      if (remoteOrigins.includes(origin)) return;
      this.#pending.push({
        update,
        by: assisting.has(doc) ? 'ai' : undefined,
      });
      clearTimeout(this.#timer);
      this.#timer = setTimeout(() => {
        this.flush().catch((error: unknown) => onError?.(error));
      }, this.#delayMs);
    };
    doc.on('update', this.#onUpdate);
  }

  /** True while edits are waiting to be sent or are being sent. */
  get dirty(): boolean {
    return this.#pending.length > 0 || this.#sending > 0;
  }

  /**
   * Sends everything collected so far. Sends run one after another; a failed
   * send keeps its updates, in order, for the next flush.
   */
  flush(): Promise<void> {
    clearTimeout(this.#timer);
    // Chain after the previous send whether it worked or not.
    this.#inFlight = this.#inFlight
      .catch(() => undefined)
      .then(async () => {
        while (this.#pending.length > 0) {
          const batch = this.#takeBatch();
          this.#sending += 1;
          const by = batch[0]?.by;
          try {
            await this.#send(
              Y.mergeUpdates(batch.map(({ update }) => update)),
              by,
            );
          } catch (error) {
            this.#pending = [...batch, ...this.#pending];
            throw error;
          } finally {
            this.#sending -= 1;
          }
        }
        this.#onIdle?.();
      });
    return this.#inFlight;
  }

  /** Stops listening. Call `flush()` first to keep pending edits. */
  destroy(): void {
    clearTimeout(this.#timer);
    this.#doc.off('update', this.#onUpdate);
  }

  /**
   * Takes updates from the front of the queue up to `maxBytes`, all by the
   * same author: the assistant's edits never merge with the user's.
   */
  #takeBatch() {
    let size = 0;
    let count = 0;
    const by = this.#pending[0]?.by;
    for (const { update, by: author } of this.#pending) {
      if (author !== by) break;
      if (count > 0 && size + update.length > this.#maxBytes) break;
      size += update.length;
      count += 1;
    }
    return this.#pending.splice(0, count);
  }
}
