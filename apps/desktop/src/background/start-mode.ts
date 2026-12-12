/**
 * How Ariadne starts: with its window, or in the tray (epic #1012). Kept
 * apart from Electron so it can be tested.
 */

/**
 * Starts Ariadne in the tray without a window: what the login item passes
 * when Start in the tray is on, and what a restart adds when Ariadne was in
 * the tray.
 */
export const BACKGROUND_ARG = '--background';

/** What a start's update trial record says, read before the first window. */
export interface StartTrial {
  /** As `trialKind` in `update-rollback.ts`. */
  kind: 'trial' | 'failed' | 'rolled-back' | 'over';
  /** The update started in the tray. */
  inTray: boolean;
}

/**
 * The first window: `shown` as usual, `none` in the tray, or `hidden` in
 * the tray but loaded, because a build on trial after an update proves
 * itself by loading its window (`update-rollback.ts`). The ten-minute rule
 * frees a hidden one (`hidden-windows.ts`).
 */
export type FirstWindow = 'shown' | 'hidden' | 'none';

/**
 * Where a start puts Ariadne: in the tray when Windows started it at
 * sign-in with Start in the tray on (`--background`), or when an update or
 * its rollback started it after one begun in the tray. Only where the tray
 * is supported.
 */
export function firstWindow({
  supported,
  args,
  trial,
}: {
  supported: boolean;
  args: readonly string[];
  trial: StartTrial | undefined;
}): FirstWindow {
  if (!supported) return 'shown';
  const fromUpdate = trial !== undefined && trial.kind !== 'over';
  const inTray = args.includes(BACKGROUND_ARG) || (fromUpdate && trial.inTray);
  if (!inTray) return 'shown';
  return trial?.kind === 'trial' ? 'hidden' : 'none';
}

/** The arguments for a restart: as now, plus `--background` in the tray. */
export function relaunchArgs(
  args: readonly string[],
  inTray: boolean,
): string[] {
  const kept = args.filter((arg) => arg !== BACKGROUND_ARG);
  return inTray ? [...kept, BACKGROUND_ARG] : kept;
}

/** A second launch that only asks to start in the tray: nothing to show. */
export function onlyBackground(args: readonly string[]): boolean {
  return args.includes(BACKGROUND_ARG);
}
