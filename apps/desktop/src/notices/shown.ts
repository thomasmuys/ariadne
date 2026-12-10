import { Notification } from 'electron';
import type { AppWindows } from '../app-windows.ts';

/** Notifications kept clickable; older ones are closed. */
const MAX_SHOWN = 20;

/** A desktop notification's words. */
export interface NoticeText {
  title: string;
  body: string;
}

/** What a click on a notification opens: `id`, sent to a window on `channel`. */
export interface NoticeTarget {
  channel: string;
  id: string;
}

/** Shows desktop notifications, while the user has them on in Settings. */
export interface Notifier {
  /** Shows `text`, replacing an earlier one with the same `key`. */
  notify(key: string, text: NoticeText, target: NoticeTarget): void;
}

/**
 * The notifications on screen or in the system's list, one per key (a run,
 * a task's reminder). Each is held until replaced or closed here: Windows
 * emits `close` when a toast moves to the Action Center, and a click there
 * must still reach it.
 */
export class ShownNotices {
  readonly #byKey = new Map<string, Notification>();
  readonly #windows: AppWindows;

  constructor(windows: AppWindows) {
    this.#windows = windows;
  }

  show(key: string, { title, body }: NoticeText, target: NoticeTarget): void {
    this.close(key);
    const notification = new Notification({ title, body });
    this.#byKey.set(key, notification);
    notification.on('click', () => bringForward(this.#windows, target));
    for (const old of this.#byKey.keys()) {
      if (this.#byKey.size <= MAX_SHOWN) break;
      this.close(old);
    }
    notification.show();
  }

  close(key: string): void {
    this.#byKey.get(key)?.close();
    this.#byKey.delete(key);
  }

  closeAll(): void {
    for (const key of [...this.#byKey.keys()]) this.close(key);
  }
}

/** Brings a window forward and has it open the target; opens one if none is. */
function bringForward(
  windows: AppWindows,
  { channel, id }: NoticeTarget,
): void {
  const open = windows.focusedOrFirst();
  if (!open) {
    const created = windows.create();
    created.webContents.once('did-finish-load', () => {
      if (!created.isDestroyed()) created.webContents.send(channel, id);
    });
    return;
  }
  if (open.isMinimized()) open.restore();
  open.show();
  open.focus();
  open.webContents.send(channel, id);
}
