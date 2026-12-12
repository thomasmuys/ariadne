import {
  app,
  BrowserWindow,
  ipcMain,
  Notification,
  type WebContents,
} from 'electron';
import { join } from 'node:path';
import type { AppWindows } from '../app-windows.ts';
import type { HostClient } from '../host-client.ts';
import {
  GET_RUN_NOTICES_CHANNEL,
  GET_SEEN_QUESTIONS_CHANNEL,
  OPEN_RUN_CHANNEL,
  RUN_NOTICES_CHANNEL,
  RUN_SEEN_CHANNEL,
  SET_RUN_NOTICES_CHANNEL,
} from './channels.ts';
import { RunNotices } from './notices.ts';
import { parseRunSeen, SeenQuestions } from './seen.ts';
import { ShownNotices, type Notifier } from '../notices/shown.ts';
import { RunNoticeStore } from './store.ts';
import { HeldNoticeStore } from '../notices/held-store.ts';
import type { NoticePauseSetup } from '../notices/pause-setup.ts';

/**
 * How long after the app's first connection main waits before listing
 * every run: the window's own start goes first (#869). Until then a run
 * that changes is still learned, only never announced. A reconnect lists
 * them at once.
 */
const SEED_DELAY_MS = 3000;

export interface RunNoticesSetup {
  windows: AppWindows;
  client: HostClient;
  /** The windows that show run `runId` in Agent runs now. */
  showing: (runId: string) => WebContents[];
  /** Pause notifications: while paused, every notice waits for its end. */
  pause: NoticePauseSetup;
}

/**
 * Desktop notifications when an agent run waits for an answer, finishes or
 * fails, unless the focused window already shows that run. A click brings a
 * window forward on that run. The user can turn them off in Settings, which
 * other features' notifications (task reminders) follow too, through the
 * `Notifier` this returns. While notifications are paused they wait, and
 * show when the pause ends. Main also shares which waiting runs the user has
 * seen, for every window's badge.
 */
export function setUpRunNotices({
  windows,
  client,
  showing,
  pause,
}: RunNoticesSetup): Notifier {
  // Windows shows nothing for an app without one; the installer sets the same.
  if (process.platform === 'win32')
    app.setAppUserModelId('dev.ariadne.desktop');
  const store = new RunNoticeStore(
    join(app.getPath('userData'), 'run-notices.json'),
  );
  let enabled = store.get();
  const notices = new RunNotices();
  const shown = new ShownNotices(windows, {
    paused: () => pause.paused,
    store: new HeldNoticeStore(
      join(app.getPath('userData'), 'held-notifications.json'),
    ),
  });
  /** Whether the focused window shows run `key` already. */
  const inView = (key: string) => {
    const focused = BrowserWindow.getFocusedWindow()?.webContents;
    return focused !== undefined && showing(key).includes(focused);
  };
  const release = () => shown.release(new Date(), inView);
  pause.onChange((_state, ended) => {
    if (ended) release();
  });
  // A pause that ran out while Ariadne was closed: what it held shows now.
  if (!pause.paused) release();

  let seedTimer: ReturnType<typeof setTimeout> | undefined;
  let everConnected = false;
  client.onState((state) => {
    clearTimeout(seedTimer);
    if (state.status !== 'connected') return;
    const seed = () => {
      client.call('runs.list', {}).then(
        (runs) => notices.seed(runs),
        (error: unknown) =>
          console.warn('[run-notices] runs.list failed', error),
      );
    };
    if (everConnected) seed();
    else seedTimer = setTimeout(seed, SEED_DELAY_MS);
    everConnected = true;
  });

  client.onEvent((event) => {
    if (event.event !== 'runs.changed') return;
    const { run } = event.data;
    // Back at work: a held "needs you" or "finished" no longer holds.
    if (run.status === 'running' || run.status === 'queued')
      shown.forgetHeld(run.id);
    const notice = notices.next(run);
    if (!notice || !enabled || !Notification.isSupported()) return;
    if (inView(notice.runId)) return;
    shown.show(notice.runId, notice, {
      channel: OPEN_RUN_CHANNEL,
      id: notice.runId,
    });
  });

  windows.handle(GET_RUN_NOTICES_CHANNEL, () => enabled);
  windows.handle(SET_RUN_NOTICES_CHANNEL, (_event, value) => {
    if (typeof value !== 'boolean') throw new Error('Not a setting');
    enabled = value;
    // The choice holds until the app restarts even if saving fails.
    try {
      store.set(value);
    } catch (error) {
      console.warn('[run-notices] could not save the setting', error);
    }
    if (!value) shown.closeAll();
    windows.send(RUN_NOTICES_CHANNEL, value);
  });

  const seen = new SeenQuestions();
  windows.handle(GET_SEEN_QUESTIONS_CHANNEL, () => seen.all());
  ipcMain.on(RUN_SEEN_CHANNEL, (event, value: unknown) => {
    if (!windows.isOwnFrame(event.senderFrame)) return;
    const run = parseRunSeen(value);
    if (!run) return;
    seen.add(run.questions);
    // Its notification has done its job.
    shown.close(run.runId);
    windows.send(RUN_SEEN_CHANNEL, run);
  });

  return {
    notify(key, text, target, action) {
      if (enabled && Notification.isSupported())
        shown.show(key, text, target, action);
    },
  };
}
