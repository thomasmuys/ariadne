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

/**
 * Collects a document's local updates and sends them in batches, so typing
 * does not cost one round trip per keystroke. Updates that arrive from
 * `remoteOrigin` (the initial load) are not sent back.
 */
export class UpdateBatcher {
  #pending: Uint8Array[] = [];
  #timer: ReturnType<typeof setTimeout> | undefined;
  #inFlight: Promise<void> = Promise.resolve();
  #send: (update: Uint8Array) => Promise<void>;
  #delayMs: number;
  #doc: Y.Doc;
  #onUpdate: (update: Uint8Array, origin: unknown) => void;

  constructor(
    doc: Y.Doc,
    send: (update: Uint8Array) => Promise<void>,
    {
      delayMs = 400,
      remoteOrigin,
    }: { delayMs?: number; remoteOrigin?: unknown } = {},
  ) {
    this.#doc = doc;
    this.#send = send;
    this.#delayMs = delayMs;
    this.#onUpdate = (update, origin) => {
      if (remoteOrigin !== undefined && origin === remoteOrigin) return;
      this.#pending.push(update);
      clearTimeout(this.#timer);
      this.#timer = setTimeout(() => void this.flush(), this.#delayMs);
    };
    doc.on('update', this.#onUpdate);
  }

  /** True while edits are waiting to be sent or are being sent. */
  get dirty(): boolean {
    return this.#pending.length > 0;
  }

  /**
   * Sends everything collected so far as one merged update. Sends run one
   * after another; a failed send keeps its updates for the next flush.
   */
  flush(): Promise<void> {
    clearTimeout(this.#timer);
    // Chain after the previous send whether it worked or not.
    this.#inFlight = this.#inFlight
      .catch(() => undefined)
      .then(async () => {
        if (this.#pending.length === 0) return;
        const batch = this.#pending;
        this.#pending = [];
        try {
          await this.#send(Y.mergeUpdates(batch));
        } catch (error) {
          this.#pending = [...batch, ...this.#pending];
          throw error;
        }
      });
    return this.#inFlight;
  }

  /** Stops listening. Call `flush()` first to keep pending edits. */
  destroy(): void {
    clearTimeout(this.#timer);
    this.#doc.off('update', this.#onUpdate);
  }
}
