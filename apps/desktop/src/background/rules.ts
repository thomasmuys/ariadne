/**
 * The rules for running in the background, apart from Electron so they can
 * be tested: where it is offered, when closing a window hides it instead,
 * and what to ask before quitting with agent runs at work.
 */

/**
 * Whether closing the last window can leave Ariadne in the notification
 * area here. Only Windows for now (epic #1012): macOS already keeps the app
 * running when its window closes, and many Linux desktops show no tray
 * icons. `ARIADNE_TRAY=1` turns it on elsewhere for end-to-end runs and the
 * benchmark.
 */
export function backgroundSupported(
  platform: NodeJS.Platform,
  env: Readonly<Record<string, string | undefined>>,
): boolean {
  return platform === 'win32' || env.ARIADNE_TRAY === '1';
}

/**
 * Whether closing a window hides it in the tray: only the last one that
 * shows, and only while the user keeps Ariadne running in the background.
 * Closing one of several windows just closes it.
 */
export function closeGoesToTray({
  keepRunning,
  otherVisibleWindows,
}: {
  keepRunning: boolean;
  otherVisibleWindows: number;
}): boolean {
  return keepRunning && otherVisibleWindows === 0;
}

/** At most this many runs are named in the quit question. */
const NAMED_RUNS = 3;

/** The question asked before quitting with runs at work, as a message box. */
export interface QuitQuestion {
  message: string;
  detail: string;
  /** Stay (first, the default and Escape), then Quit anyway. */
  buttons: [string, string];
}

/**
 * What to ask before quitting while agent runs work, or undefined when none
 * does. `runs` are the titles of the runs at work; `inTray` says whether
 * staying means staying in the tray.
 */
export function quitQuestion(
  runs: readonly string[],
  inTray: boolean,
): QuitQuestion | undefined {
  if (runs.length === 0) return undefined;
  const count =
    runs.length === 1 ? 'An agent run is' : `${runs.length} agent runs are`;
  const named = runs.slice(0, NAMED_RUNS).map((title) => `• ${title}`);
  if (runs.length > NAMED_RUNS)
    named.push(`and ${runs.length - NAMED_RUNS} more`);
  return {
    message: `${count} still working`,
    detail: `${named.join('\n')}\n\nQuitting stops ${runs.length === 1 ? 'it' : 'them'}; you can resume ${runs.length === 1 ? 'it' : 'them'} later from Agent runs.`,
    buttons: [
      inTray ? 'Keep running in the tray' : 'Don’t quit',
      'Quit anyway',
    ],
  };
}
