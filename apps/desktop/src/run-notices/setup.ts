import { app, BrowserWindow, Notification, type WebContents } from 'electron';
import { join } from 'node:path';
import type { AppWindows } from '../app-windows.ts';
import type { HostClient } from '../host-client.ts';
import {
  GET_RUN_NOTICES_CHANNEL,
  OPEN_RUN_CHANNEL,
  RUN_NOTICES_CHANNEL,
  SET_RUN_NOTICES_CHANNEL,
} from './channels.ts';
import { RunNotices, type RunNotice } from './notices.ts';
import { RunNoticeStore } from './store.ts';

export interface RunNoticesSetup {
  windows: AppWindows;
  client: HostClient;
  /** The windows that show run `runId` in Agent runs now. */
  showing: (runId: string) => WebContents[];
}

/**
 * Desktop notifications when an agent run waits for an answer, finishes or
 * fails, unless the focused window already shows that run. A click brings a
 * window forward on that run. The user can turn them off in Settings.
 */
export function setUpRunNotices({
  windows,
  client,
  showing,
}: RunNoticesSetup): void {
  const store = new RunNoticeStore(
    join(app.getPath('userData'), 'run-notices.json'),
  );
  let enabled = store.get();
  const notices = new RunNotices();
  // Held so a notice is not garbage collected before its click arrives.
  const shown = new Map<string, Notification>();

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
    show(notice);
  });

  function show({ runId, title, body }: RunNotice): void {
    shown.get(runId)?.close();
    const notification = new Notification({ title, body });
    shown.set(runId, notification);
    notification.on('click', () => openRun(windows, runId));
    notification.on('close', () => {
      if (shown.get(runId) === notification) shown.delete(runId);
    });
    notification.show();
  }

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
    if (!value) for (const notification of shown.values()) notification.close();
    windows.send(RUN_NOTICES_CHANNEL, value);
  });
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
