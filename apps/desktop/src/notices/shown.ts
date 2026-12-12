import { Notification } from 'electron';
import type { AppWindows } from '../app-windows.ts';

/** Notifications kept clickable; older ones are closed. */
const MAX_SHOWN = 20;

/** A desktop notification's words. */
export interface NoticeText {
  title: string;
  body: string;
  /**
   * When the notice stops being worth showing, as an ISO time: one held
   * back by a pause past it is dropped (a meeting that has started).
   */
  staleAt?: string;
}

/** What a click on a notification opens: `id`, sent to a window on `channel`. */
export interface NoticeTarget {
  channel: string;
  id: string;
}

/**
 * A button on a notification, such as Join. macOS and Windows show it;
 * Linux shows none, so a click on the notification must also lead there.
 */
export interface NoticeAction {
  text: string;
  run(): void;
}

/** Shows desktop notifications, while the user has them on in Settings. */
export interface Notifier {
  /** Shows `text`, replacing an earlier one with the same `key`. */
  notify(
    key: string,
    text: NoticeText,
    target: NoticeTarget,
    action?: NoticeAction,
  ): void;
}

interface Held {
  text: NoticeText;
  target: NoticeTarget;
  action: NoticeAction | undefined;
}

/**
 * The notifications on screen or in the system's list, one per key (a run,
 * a task's reminder). Each is held until replaced or closed here: Windows
 * emits `close` when a toast moves to the Action Center, and a click there
 * must still reach it. While `paused` says so, notices wait instead, the
 * latest per key, until `release`.
 */
export class ShownNotices {
  readonly #byKey = new Map<string, Notification>();
  readonly #held = new Map<string, Held>();
  readonly #windows: AppWindows;
  readonly #paused: () => boolean;

  constructor(windows: AppWindows, paused: () => boolean = () => false) {
    this.#windows = windows;
    this.#paused = paused;
  }

  show(
    key: string,
    text: NoticeText,
    target: NoticeTarget,
    action?: NoticeAction,
  ): void {
    this.close(key);
    if (this.#paused()) {
      this.#held.set(key, { text, target, action });
      for (const old of this.#held.keys()) {
        if (this.#held.size <= MAX_SHOWN) break;
        this.#held.delete(old);
      }
      return;
    }
    const { title, body } = text;
    const notification = new Notification({
      title,
      body,
      ...(action ? { actions: [{ type: 'button', text: action.text }] } : {}),
    });
    this.#byKey.set(key, notification);
    notification.on('click', () => bringForward(this.#windows, target));
    if (action) notification.on('action', () => action.run());
    for (const old of this.#byKey.keys()) {
      if (this.#byKey.size <= MAX_SHOWN) break;
      this.close(old);
    }
    notification.show();
  }

  /** Closes the notice under `key`, shown or held. */
  close(key: string): void {
    this.#byKey.get(key)?.close();
    this.#byKey.delete(key);
    this.#held.delete(key);
  }

  /** Drops a held notice under `key`, which no longer applies. */
  forgetHeld(key: string): void {
    this.#held.delete(key);
  }

  closeAll(): void {
    for (const key of [...this.#byKey.keys()]) this.close(key);
    this.#held.clear();
  }

  /** The pause ended: shows what it held, except what went stale meanwhile. */
  release(now = new Date()): void {
    const held = [...this.#held];
    this.#held.clear();
    for (const [key, { text, target, action }] of held) {
      if (text.staleAt && Date.parse(text.staleAt) <= now.getTime()) continue;
      this.show(key, text, target, action);
    }
  }
}

/** Brings a window forward and has it open the target; opens one if none is. */
export function bringForward(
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
