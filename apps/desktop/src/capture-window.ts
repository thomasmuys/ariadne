import {
  app,
  BrowserWindow,
  nativeTheme,
  screen,
  type WebFrameMain,
} from 'electron';
import { join } from 'node:path';
import { windowBackground } from './theme.ts';
import { DEFAULT_THEME, type ThemeInput } from './theme-palette.ts';

const WIDTH = 560;
const HEIGHT = 104;
/** Tallest the window grows, for the list `>` opens. */
const MAX_HEIGHT = 420;
/** How many pixels larger than asked the window may come out (see setHeight). */
const SIZE_SLACK = 4;

/** The window's height for `height` pixels of content, within its bounds. */
function clampHeight(height: number): number {
  return Math.round(Math.min(MAX_HEIGHT, Math.max(HEIGHT, height)));
}

/**
 * Whether the window shows at about the size asked for. Windows' rounding at
 * 125 % or 150 % scaling makes it a few pixels larger, which is fine.
 */
function isNearSize(
  bounds: { width: number; height: number },
  height: number,
): boolean {
  return (
    Math.abs(bounds.width - WIDTH) <= SIZE_SLACK &&
    Math.abs(bounds.height - height) <= SIZE_SLACK
  );
}

/**
 * The small always-on-top window that captures a note or a task from any app,
 * opened by the global hotkey (`CaptureShortcut`) or the sidebar's button.
 * It is created on first use and then hidden, not closed, so it opens at once.
 * It hides when it loses focus and keeps what was typed until the app quits
 * or its last main window closes; a one-line box is not worth a prompt.
 */
export class CaptureWindow {
  #window: BrowserWindow | null = null;
  #height = HEIGHT;
  /** The chosen accent and contrast, for the native background. */
  #theme: ThemeInput = DEFAULT_THEME;

  /** Whether `frame` is the capture window's page. */
  isFrame(frame: WebFrameMain | null): boolean {
    const window = this.#window;
    return (
      frame !== null &&
      window !== null &&
      !window.isDestroyed() &&
      window.webContents.mainFrame === frame
    );
  }

  /** Whether the window shows and has the keyboard. */
  isFocused(): boolean {
    const window = this.#window;
    return !!window && !window.isDestroyed() && window.isFocused();
  }

  /**
   * Grows or shrinks the window to `height` pixels of content, within its
   * bounds, keeping its top left corner where it is.
   *
   * The size it asks for is always its own (`WIDTH` and the height it last
   * set), never one read back from the window: on Windows at 125 % or 150 %
   * scaling a frameless, non-resizable window comes out a little larger than
   * asked, and writing that back makes it grow (see docs/lessons.md). A size
   * far from the one asked for (a move between displays with different
   * scaling) is asked for again.
   */
  setHeight(height: number): void {
    const window = this.#window;
    if (!Number.isFinite(height) || !window || window.isDestroyed()) return;
    const next = clampHeight(height);
    const bounds = window.getBounds();
    if (next === this.#height && isNearSize(bounds, next)) return;
    this.#height = next;
    window.setBounds({ x: bounds.x, y: bounds.y, width: WIDTH, height: next });
  }

  show(): void {
    const window = this.#ensure();
    this.#place(window);
    // macOS does not focus a window of an app in the background otherwise.
    if (process.platform === 'darwin') app.focus({ steal: true });
    window.show();
    window.focus();
  }

  hide(): void {
    const window = this.#window;
    if (window && !window.isDestroyed() && window.isVisible()) window.hide();
  }

  /**
   * Repaints the window's background after the theme changed; `theme`
   * replaces the accent and contrast it is worked out from.
   */
  syncTheme(theme: ThemeInput = this.#theme): void {
    this.#theme = theme;
    const window = this.#window;
    if (window && !window.isDestroyed()) {
      window.setBackgroundColor(
        windowBackground('capture', nativeTheme.shouldUseDarkColors, theme),
      );
    }
  }

  /** Sends a message to the window's page, if it is open. */
  send(channel: string, payload: unknown): void {
    const window = this.#window;
    if (window && !window.isDestroyed())
      window.webContents.send(channel, payload);
  }

  /** Closes the window for good, so the app can quit with its last window. */
  destroy(): void {
    const window = this.#window;
    this.#window = null;
    if (window && !window.isDestroyed()) window.destroy();
  }

  #ensure(): BrowserWindow {
    if (this.#window && !this.#window.isDestroyed()) return this.#window;
    const window = new BrowserWindow({
      width: WIDTH,
      height: HEIGHT,
      show: false,
      frame: false,
      resizable: false,
      movable: true,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      title: 'Quick capture',
      backgroundColor: windowBackground(
        'capture',
        nativeTheme.shouldUseDarkColors,
        this.#theme,
      ),
      webPreferences: {
        preload: join(import.meta.dirname, 'preload.cjs'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
      },
    });
    // Above full-screen apps too, where the platform allows it.
    window.setAlwaysOnTop(true, 'floating');
    window.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      // Otherwise macOS briefly hides the Dock icon and every window.
      skipTransformProcessType: true,
    });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (event) => event.preventDefault());
    window.on('blur', () => this.hide());
    window.on('closed', () => {
      if (this.#window === window) this.#window = null;
    });
    void window.loadFile(join(import.meta.dirname, 'capture.html'));
    this.#window = window;
    return window;
  }

  /** Centres the window near the top of the screen the pointer is on. */
  #place(window: BrowserWindow): void {
    const { workArea } = screen.getDisplayNearestPoint(
      screen.getCursorScreenPoint(),
    );
    window.setBounds({
      x: Math.round(workArea.x + (workArea.width - WIDTH) / 2),
      y: Math.round(workArea.y + workArea.height * 0.25),
      width: WIDTH,
      height: this.#height,
    });
  }
}
