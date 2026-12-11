import { isRunLive } from '@ariadne/contracts';
import { app, dialog } from 'electron';
import type { AppWindows } from '../app-windows.ts';
import type { HostClient } from '../host-client.ts';
import { withTimeout } from '../with-timeout.ts';
import { quitQuestion } from './rules.ts';

/** How long Quit waits for the host to list the runs before quitting anyway. */
const RUNS_WAIT_MS = 2000;

/**
 * Quitting for real, from the tray, the app menu, Ctrl+Q or Settings. While
 * agent runs work it asks first: staying keeps everything as it was (in the
 * tray when the window was closed), Quit anyway stops them as interrupted,
 * as any quit does. A quit Windows or an update starts never asks: it runs
 * `app.quit()` itself.
 */
export function createQuit({
  windows,
  client,
  inTray,
}: {
  windows: AppWindows;
  client: HostClient;
  /** Whether staying means staying in the tray. */
  inTray: () => boolean;
}): () => Promise<void> {
  let asking = false;
  return async () => {
    // A second Quit while the question shows changes nothing.
    if (asking) return;
    asking = true;
    try {
      const working = await workingRuns(client);
      const question = quitQuestion(working, inTray());
      if (question) {
        const options = {
          type: 'question' as const,
          ...question,
          defaultId: 0,
          cancelId: 0,
          noLink: true,
        };
        const parent = windows.focused();
        const { response } = parent
          ? await dialog.showMessageBox(parent, options)
          : await dialog.showMessageBox(options);
        if (response !== 1) return;
      }
      app.quit();
    } finally {
      asking = false;
    }
  };
}

/** The titles of the runs at work; none when the host can't say in time. */
async function workingRuns(client: HostClient): Promise<string[]> {
  if (client.state.status !== 'connected') return [];
  try {
    const runs = await withTimeout(client.call('runs.list', {}), RUNS_WAIT_MS);
    return (runs ?? [])
      .filter((run) => isRunLive(run.status))
      .map((run) => run.title);
  } catch (error) {
    // Quitting must work with a host that is gone or stuck.
    console.warn('[background] could not list the runs before quitting', error);
    return [];
  }
}
