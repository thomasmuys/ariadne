import { ChoiceFile } from './choice-file.ts';

/**
 * What the browser shows when Ariadne starts (Settings › Browser): the tabs
 * it had, or a new tab after the pinned ones.
 */
export type OnStart = 'continue' | 'new-tab';

/** Continue where you left off, unless the user chose otherwise. */
export const DEFAULT_ON_START: OnStart = 'continue';

export const isOnStart = (value: unknown): value is OnStart =>
  value === 'continue' || value === 'new-tab';

/** The choice of what the browser shows at start, kept in a file. */
export class OnStartStore extends ChoiceFile<OnStart> {
  constructor(file: string) {
    super({ file, key: 'onStart', is: isOnStart, fallback: DEFAULT_ON_START });
  }
}
