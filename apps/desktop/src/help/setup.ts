import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AppWindows } from '../app-windows.ts';
import type { GuideBundle } from './guide.ts';
import { GUIDE_CHANNEL } from './guide-channels.ts';

/** The guide's file in the built app; `build.mjs` writes it. */
export const GUIDE_FILE = 'guide.json';

/**
 * Serves the guide the app was built with to its windows. It is read once,
 * on the first ask, and kept: it can't change while the app runs.
 */
export function handleHelp(
  windows: AppWindows,
  file = join(import.meta.dirname, GUIDE_FILE),
): void {
  let guide: Promise<GuideBundle> | undefined;
  windows.handle(GUIDE_CHANNEL, () => {
    guide ??= readFile(file, 'utf8').then(
      (text) => JSON.parse(text) as GuideBundle,
    );
    // A failed read is tried again on the next ask.
    void guide.catch(() => (guide = undefined));
    return guide;
  });
}
