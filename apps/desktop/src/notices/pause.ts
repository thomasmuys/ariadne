import { readJsonFile, writeJsonFile } from '../json-file.ts';
import {
  parsePause,
  pauseEnd,
  type PauseChoice,
  type PauseState,
} from './pause-rules.ts';

/** The longest a timer may wait in Node; a longer pause checks again then. */
const MAX_TIMER_MS = 2 ** 31 - 1;

export interface NoticePauseOptions {
  /** Where the pause is kept, so it holds after a restart. */
  file: string;
  now?: () => Date;
  /** The pause started, changed or ended (`ended` when it ran out or was lifted). */
  onChange: (state: PauseState, ended: boolean) => void;
}

/**
 * Pause notifications (#1043): while paused, notifications are held back
 * and show once the pause ends. Kept in the app's data folder, so a pause
 * until the morning still holds after a restart; one that ran out while
 * Ariadne was closed is over at the next start.
 */
export class NoticePause {
  readonly #options: NoticePauseOptions;
  readonly #now: () => Date;
  #state: PauseState;
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(options: NoticePauseOptions) {
    this.#options = options;
    this.#now = options.now ?? (() => new Date());
    const stored = parsePause(readJsonFile(options.file));
    this.#state = stored && !this.#over(stored) ? stored : { paused: false };
    this.#schedule();
  }

  /** The pause as it stands; one whose time has come is over. */
  get state(): PauseState {
    if (this.#over(this.#state)) this.#end();
    return this.#state;
  }

  get paused(): boolean {
    return this.state.paused;
  }

  pause(choice: PauseChoice): void {
    const end = pauseEnd(choice, this.#now());
    this.#set({ paused: true, until: end ? end.toISOString() : null }, false);
  }

  /** Turns notifications back on; held ones show now. */
  resume(): void {
    if (this.#state.paused) this.#end();
  }

  close(): void {
    clearTimeout(this.#timer);
  }

  #over(state: PauseState): boolean {
    return (
      state.paused &&
      state.until !== null &&
      Date.parse(state.until) <= this.#now().getTime()
    );
  }

  #end(): void {
    this.#set({ paused: false }, true);
  }

  #set(state: PauseState, ended: boolean): void {
    this.#state = state;
    try {
      writeJsonFile(
        this.#options.file,
        state.paused ? { until: state.until } : {},
      );
    } catch (error) {
      // It still holds until Ariadne restarts.
      console.warn('[notices] could not keep the pause', error);
    }
    this.#schedule();
    this.#options.onChange(state, ended);
  }

  #schedule(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    const state = this.#state;
    if (!state.paused || state.until === null) return;
    const wait = Date.parse(state.until) - this.#now().getTime();
    this.#timer = setTimeout(
      () => {
        // A sleeping computer fires late, a long pause early: check the time.
        if (this.#over(this.#state)) this.#end();
        else this.#schedule();
      },
      Math.min(Math.max(wait, 0), MAX_TIMER_MS),
    );
    this.#timer.unref();
  }
}
