import type { FiltersEngine } from '@ghostery/adblocker';
import { readEngine, type ListTexts } from './ad-block-lists.ts';

/** Lists older than this are downloaded again. */
export const REFRESH_AFTER_MS = 2 * 24 * 60 * 60 * 1000;
/** How often the lists' age is checked while blocking is on. */
export const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
/** How long after a failed download it is tried again. */
export const RETRY_AFTER_MS = 60 * 60 * 1000;

/** What the engine needs from main: its file, the network and the worker. */
export interface EngineDeps {
  /** The engine file and when it was written, or undefined when there is none. */
  readFile(): Promise<{ bytes: Uint8Array; savedAt: number } | undefined>;
  writeFile(bytes: Uint8Array): Promise<void>;
  download(): Promise<ListTexts>;
  /** Parses the lists apart from main and returns the engine's bytes. */
  build(texts: ListTexts): Promise<Uint8Array>;
  now(): number;
  /** Runs `run` after `ms`, without keeping the app open. */
  later(run: () => void, ms: number): () => void;
  /** The lists in use were downloaded at `at`, or the download failed. */
  onLoaded(result: { at: Date } | { error: string }): void;
}

/**
 * The filter engine in use while blocking is on: read from its file at
 * once, downloaded again when missing, unreadable or older than two days,
 * and checked again every few hours. Off, it is dropped and nothing is
 * downloaded.
 */
export class AdBlockEngine {
  readonly #deps: EngineDeps;
  #engine: FiltersEngine | undefined;
  /** Grows on each start and stop, so work from an earlier start is dropped. */
  #run = 0;
  #running = false;
  #savedAt: number | undefined;
  #cancelTimer: (() => void) | undefined;

  constructor(deps: EngineDeps) {
    this.#deps = deps;
  }

  /** The engine, or undefined before the lists are read: nothing is blocked then. */
  get engine(): FiltersEngine | undefined {
    return this.#engine;
  }

  /** Starts using the lists; does nothing when already started. */
  start(): void {
    if (this.#running) return;
    this.#running = true;
    const run = ++this.#run;
    void this.#load(run);
  }

  /** Drops the engine and stops downloading. */
  stop(): void {
    if (!this.#running) return;
    this.#running = false;
    this.#run++;
    this.#cancelTimer?.();
    this.#cancelTimer = undefined;
    this.#engine = undefined;
    // Without an engine the file must be read again, and downloaded if gone.
    this.#savedAt = undefined;
  }

  async #load(run: number): Promise<void> {
    const saved = await this.#deps.readFile().catch(() => undefined);
    if (run !== this.#run) return;
    const engine = saved && readEngine(saved.bytes);
    if (saved && engine) {
      this.#engine = engine;
      this.#savedAt = saved.savedAt;
      this.#deps.onLoaded({ at: new Date(saved.savedAt) });
    }
    await this.#check(run);
  }

  /** Downloads the lists if they are old, then checks again later. */
  async #check(run: number): Promise<void> {
    const old =
      this.#engine === undefined ||
      this.#savedAt === undefined ||
      this.#deps.now() - this.#savedAt >= REFRESH_AFTER_MS;
    let wait = CHECK_EVERY_MS;
    if (old) {
      try {
        await this.#refresh(run);
      } catch (error) {
        if (run !== this.#run) return;
        const text = error instanceof Error ? error.message : String(error);
        this.#deps.onLoaded({ error: text });
        wait = RETRY_AFTER_MS;
      }
    }
    if (run !== this.#run) return;
    this.#cancelTimer = this.#deps.later(() => void this.#check(run), wait);
  }

  async #refresh(run: number): Promise<void> {
    const bytes = await this.#deps.build(await this.#deps.download());
    if (run !== this.#run) return;
    const engine = readEngine(bytes);
    if (!engine) throw new Error('The filter lists could not be read');
    this.#engine = engine;
    this.#savedAt = this.#deps.now();
    this.#deps.onLoaded({ at: new Date(this.#savedAt) });
    // The engine holds this session even when keeping it fails.
    await this.#deps.writeFile(bytes).catch((error: unknown) => {
      console.warn('Could not keep the filter lists', error);
    });
  }
}
