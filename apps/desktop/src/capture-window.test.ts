import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * How much larger than asked a frameless, non-resizable window comes out on
 * Windows at 125 % or 150 % scaling (DIP to pixel rounding and the size
 * constraints Electron sets from the asked size).
 */
const INFLATE = 2;

/** A stand-in for the capture window that comes out larger than asked. */
class FakeWindow extends EventEmitter {
  static last: FakeWindow | null = null;
  bounds: Rect;
  asked: Rect[] = [];
  /** What the page's `ResizeObserver` does when the window's size changes. */
  onResize: (() => void) | null = null;
  webContents = {
    mainFrame: {},
    send: vi.fn(),
    setWindowOpenHandler: vi.fn(),
    on: vi.fn(),
  };
  #visible = false;
  constructor(options: { width: number; height: number }) {
    super();
    this.bounds = { x: 0, y: 0, width: options.width, height: options.height };
    FakeWindow.last = this;
  }
  getBounds(): Rect {
    return { ...this.bounds };
  }
  setBounds(bounds: Rect): void {
    this.asked.push(bounds);
    // A window that keeps resizing itself fails here, not with a stack overflow.
    if (this.asked.length > 200) throw new Error('The window keeps resizing.');
    const before = this.bounds;
    this.bounds = {
      x: bounds.x,
      y: bounds.y,
      width: bounds.width + INFLATE,
      height: bounds.height + INFLATE,
    };
    if (
      before.width !== this.bounds.width ||
      before.height !== this.bounds.height
    )
      this.onResize?.();
  }
  isDestroyed = () => false;
  isVisible = () => this.#visible;
  isFocused = () => this.#visible;
  show(): void {
    this.#visible = true;
  }
  hide(): void {
    this.#visible = false;
  }
  focus = vi.fn();
  setAlwaysOnTop = vi.fn();
  setVisibleOnAllWorkspaces = vi.fn();
  setBackgroundColor = vi.fn();
  loadFile = vi.fn(() => Promise.resolve());
  destroy = vi.fn();
}

vi.mock('electron', () => ({
  app: { focus: vi.fn() },
  BrowserWindow: FakeWindow,
  nativeTheme: { shouldUseDarkColors: false },
  screen: {
    getCursorScreenPoint: () => ({ x: 10, y: 10 }),
    getDisplayNearestPoint: () => ({
      workArea: { x: 0, y: 0, width: 1536, height: 824 },
    }),
  },
}));

const { CaptureWindow } = await import('./capture-window.ts');

/** The page's content: one line, or the taller list `>` opens. */
let contentHeight = 104;

function open(capture: InstanceType<typeof CaptureWindow>): FakeWindow {
  capture.show();
  const window = FakeWindow.last!;
  // The page's ResizeObserver answers every size change with its height.
  window.onResize = () => capture.setHeight(contentHeight);
  window.onResize();
  return window;
}

/** The page's content changes height, and the page says so. */
function fit(capture: InstanceType<typeof CaptureWindow>, height: number) {
  contentHeight = height;
  capture.setHeight(height);
}

describe('quick capture window', () => {
  beforeEach(() => {
    FakeWindow.last = null;
    contentHeight = 104;
  });

  it('keeps its width however often it opens', () => {
    const capture = new CaptureWindow();
    const widths: number[] = [];
    for (let i = 0; i < 20; i++) {
      const window = open(capture);
      fit(capture, i % 2 ? 104 : 300);
      widths.push(window.getBounds().width);
      capture.hide();
    }
    expect(new Set(widths).size).toBe(1);
    const window = FakeWindow.last!;
    expect(window.asked.every((bounds) => bounds.width === 560)).toBe(true);
    expect(window.asked.every((bounds) => bounds.x === 488)).toBe(true);
  });

  it('only resizes when the height changes', () => {
    const capture = new CaptureWindow();
    const window = open(capture);
    const asked = window.asked.length;
    for (let i = 0; i < 5; i++) fit(capture, 104);
    expect(window.asked).toHaveLength(asked);
    fit(capture, 260);
    expect(window.asked.at(-1)).toMatchObject({ width: 560, height: 260 });
  });

  it('keeps its height within bounds', () => {
    const capture = new CaptureWindow();
    const window = open(capture);
    fit(capture, 5000);
    expect(window.asked.at(-1)?.height).toBe(420);
    fit(capture, 10);
    expect(window.asked.at(-1)?.height).toBe(104);
    const asked = window.asked.length;
    fit(capture, Number.NaN);
    expect(window.asked).toHaveLength(asked);
  });

  it('keeps the place the box was dragged to when it grows', () => {
    const capture = new CaptureWindow();
    const window = open(capture);
    window.bounds = { ...window.bounds, x: 100, y: 50 };
    fit(capture, 300);
    expect(window.asked.at(-1)).toEqual({
      x: 100,
      y: 50,
      width: 560,
      height: 300,
    });
  });

  it('asks again when it came out far from the size asked', () => {
    const capture = new CaptureWindow();
    const window = open(capture);
    // Moved to a display with other scaling, Windows resized it.
    window.bounds = { ...window.bounds, width: 700, height: 130 };
    const asked = window.asked.length;
    fit(capture, 104);
    expect(window.asked).toHaveLength(asked + 1);
    expect(window.asked.at(-1)).toMatchObject({ width: 560, height: 104 });
  });
});
