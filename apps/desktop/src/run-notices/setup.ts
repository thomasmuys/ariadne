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
import { RunNotices, type RunNotice } from './notices.ts';
import { parseRunSeen, SeenQuestions } from './seen.ts';
import { RunNoticeStore } from './store.ts';

/** Notifications kept clickable; older ones are closed. */
const MAX_SHOWN = 20;

export interface RunNoticesSetup {
  windows: AppWindows;
  client: HostClient;
  /** The windows that show run `runId` in Agent runs now. */
  showing: (runId: string) => WebContents[];
}

/**
 * Desktop notifications when an agent run waits for an answer, finishes or
 * fails, unless the focused window already shows that run. A click brings a
 * window forward on that run. The user can turn them off in Settings. Main
 * also shares which waiting runs the user has seen, for every window's badge.
 */
export function setUpRunNotices({
  windows,
  client,
  showing,
}: RunNoticesSetup): void {
  // Windows shows nothing for an app without one; the installer sets the same.
  if (process.platform === 'win32')
    app.setAppUserModelId('dev.ariadne.desktop');
  const store = new RunNoticeStore(
    join(app.getPath('userData'), 'run-notices.json'),
  );
  let enabled = store.get();
  const notices = new RunNotices();
  const shown = new ShownNotices(windows);

  client.onState((state) => {
    if (state.status !== 'connected') return;
    client.call('runs.list', {}).then(
      (runs) => notices.seed(runs),
      (error: unknown) => console.warn('[run-notices] runs.list failed', error),
    );
  });

  client.onEvent((event) => {
    if (event.event !== 'runs.changed') return;
    const notice = notices.next(event.data.run);
    if (!notice || !enabled || !Notification.isSupported()) return;
    const focused = BrowserWindow.getFocusedWindow()?.webContents;
    if (focused && showing(notice.runId).includes(focused)) return;
    shown.show(notice);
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
}

/**
 * The notifications on screen or in the system's list, one per run. Each is
 * held until replaced or closed here: Windows emits `close` when a toast
 * moves to the Action Center, and a click there must still reach it.
 */
class ShownNotices {
  readonly #byRun = new Map<string, Notification>();
  readonly #windows: AppWindows;

  constructor(windows: AppWindows) {
    this.#windows = windows;
  }

  show({ runId, title, body }: RunNotice): void {
    this.close(runId);
    const notification = new Notification({ title, body });
    this.#byRun.set(runId, notification);
    notification.on('click', () => openRun(this.#windows, runId));
    for (const id of this.#byRun.keys()) {
      if (this.#byRun.size <= MAX_SHOWN) break;
      this.close(id);
    }
    notification.show();
  }

  close(runId: string): void {
    this.#byRun.get(runId)?.close();
    this.#byRun.delete(runId);
  }

  closeAll(): void {
    for (const runId of [...this.#byRun.keys()]) this.close(runId);
  }
}

/** Brings a window forward and has it show the run; opens one if none is. */
function openRun(windows: AppWindows, runId: string): void {
  const open = windows.focusedOrFirst();
  if (!open) {
    const created = windows.create();
    created.webContents.once('did-finish-load', () => {
      if (!created.isDestroyed())
        created.webContents.send(OPEN_RUN_CHANNEL, runId);
    });
    return;
  }
  if (open.isMinimized()) open.restore();
  open.show();
  open.focus();
  open.webContents.send(OPEN_RUN_CHANNEL, runId);
}
