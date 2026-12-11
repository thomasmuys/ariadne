import { powerMonitor, screen, type BrowserWindow } from 'electron';
import {
  placeWindow,
  WindowStateStore,
  type Rect,
  type WindowState,
} from './store.ts';

/** How long a window must stay put before its new state is written. */
const SAVE_DELAY_MS = 500;

/** How far down and right a new window opens from the one it came from. */
const NEW_WINDOW_STEP = 28;

const CHANGES = [
  'resize',
  'move',
  'maximize',
  'unmaximize',
  'enter-full-screen',
  'leave-full-screen',
] as const;

/**
 * Remembers how the main window was left (size, place, maximized, full
 * screen) and opens the next one the same way, after a quit, an update or a
 * crash. The window the user last moved or focused is the one remembered.
 */
export class WindowStateKeeper {
  readonly #store: WindowStateStore;
  /**
   * Each window's bounds when last neither maximized nor full screen, for
   * Linux: it reports a window opened full screen as having full-screen
   * normal bounds. Windows and macOS report them right, and move them with
   * a maximized window sent to another monitor.
   */
  readonly #normal = new WeakMap<BrowserWindow, Rect>();
  #latest: BrowserWindow | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #watchingShutdown = false;

  constructor(file: string) {
    this.#store = new WindowStateStore(file);
  }

  /** Where and how to open a window: as saved, fitted to today's screens. */
  place(): WindowState {
    return placeWindow(
      this.#store.get(),
      screen.getAllDisplays().map((display) => display.workArea),
      screen.getPrimaryDisplay().workArea,
    );
  }

  /**
   * Where a new window opens beside `window`: its size, a step down and to
   * the right, fitted to today's screens, neither maximized nor full screen.
   */
  placeBeside(window: BrowserWindow): WindowState {
    const { x, y, width, height } = this.#normalBounds(window);
    return placeWindow(
      {
        bounds: {
          x: x + NEW_WINDOW_STEP,
          y: y + NEW_WINDOW_STEP,
          width,
          height,
        },
        maximized: false,
        fullScreen: false,
      },
      screen.getAllDisplays().map((display) => display.workArea),
      screen.getPrimaryDisplay().workArea,
    );
  }

  /**
   * Saves `window`'s state whenever it changes and when it closes. `normal`
   * is the size and place it opened at before any maximize.
   */
  track(window: BrowserWindow, normal: Rect): void {
    this.#watchShutdown();
    this.#normal.set(window, normal);
    this.#latest = window;
    const changed = () => {
      this.#latest = window;
      if (isNormal(window)) this.#normal.set(window, window.getBounds());
      this.#schedule();
    };
    // Electron types `on` per event name; these all pass no arguments.
    for (const event of CHANGES) window.on(event as 'resize', changed);
    window.on('focus', () => {
      this.#latest = window;
    });
    // Windows' log off or shut down, which may skip the close below.
    window.on('session-end', () => this.saveNow());
    window.on('close', () => {
      if (this.#isLatest(window)) this.#write(window);
    });
    window.on('closed', () => {
      if (this.#latest === window) this.#latest = undefined;
    });
  }

  /** Writes the remembered window's state now, before a quit or update. */
  saveNow(): void {
    if (this.#latest) this.#write(this.#latest);
  }

  /** A shutdown on Linux and macOS may skip the windows' own close. */
  #watchShutdown(): void {
    // powerMonitor works only once the app is ready, as windows are.
    if (this.#watchingShutdown) return;
    this.#watchingShutdown = true;
    powerMonitor.on('shutdown', () => this.saveNow());
  }

  #normalBounds(window: BrowserWindow): Rect {
    if (isNormal(window)) return window.getBounds();
    const kept =
      process.platform === 'linux' ? this.#normal.get(window) : undefined;
    return kept ?? window.getNormalBounds();
  }

  #isLatest(window: BrowserWindow): boolean {
    return (
      this.#latest === undefined ||
      this.#latest === window ||
      this.#latest.isDestroyed()
    );
  }

  #schedule(): void {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.saveNow(), SAVE_DELAY_MS);
  }

  #write(window: BrowserWindow): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    // A minimized window reports neither maximized nor full screen: keep
    // the state it had before.
    if (window.isDestroyed() || window.isMinimized()) return;
    try {
      this.#store.set({
        bounds: this.#normalBounds(window),
        maximized: window.isMaximized(),
        fullScreen: window.isFullScreen(),
      });
    } catch (error) {
      // A full disk or a locked file: the next start opens at the default.
      console.warn('[windows] could not save the window state', error);
    }
  }
}

function isNormal(window: BrowserWindow): boolean {
  return !(
    window.isMaximized() ||
    window.isFullScreen() ||
    window.isMinimized()
  );
}
