import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest';
import type { BrowserWindow } from 'electron';
import type { Rect } from './store.ts';

const screen = { x: 0, y: 0, width: 1920, height: 1040 };
vi.mock('electron', () => ({
  powerMonitor: new EventEmitter(),
  screen: {
    getAllDisplays: () => [{ workArea: screen }],
    getPrimaryDisplay: () => ({ workArea: screen }),
  },
}));

const { WindowStateKeeper } = await import('./keeper.ts');
const { WindowStateStore } = await import('./store.ts');

/**
 * A stand-in for a BrowserWindow. Like Windows, it keeps its normal bounds
 * while maximized and moves them along when sent to another monitor.
 */
class FakeWindow extends EventEmitter {
  bounds: Rect;
  normal: Rect;
  maximized = false;
  fullScreen = false;
  minimized = false;
  destroyed = false;

  constructor(bounds: Rect) {
    super();
    this.bounds = bounds;
    this.normal = bounds;
  }
  getBounds = () => this.bounds;
  getNormalBounds = () => this.normal;
  isMaximized = () => this.maximized;
  isFullScreen = () => this.fullScreen;
  isMinimized = () => this.minimized;
  isDestroyed = () => this.destroyed;

  setBounds(bounds: Rect): void {
    this.bounds = bounds;
    this.normal = bounds;
    this.emit('resize');
  }
  maximize(): void {
    this.maximized = true;
    this.bounds = screen;
    this.emit('maximize');
  }
  asWindow(): BrowserWindow {
    return this as unknown as BrowserWindow;
  }
}

const start = { x: 100, y: 80, width: 1200, height: 800 };
let dir: string;
let file: string;
beforeEach(() => {
  vi.useFakeTimers();
  dir = mkdtempSync(join(tmpdir(), 'window-keeper-'));
  file = join(dir, 'window-state.json');
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
});

function setup() {
  const keeper = new WindowStateKeeper(file);
  const window = new FakeWindow(start);
  keeper.track(window.asWindow(), start);
  const saved = () => new WindowStateStore(file).get();
  return { keeper, window, saved };
}

describe('WindowStateKeeper', () => {
  it('opens a first window at the default size', () => {
    expect(new WindowStateKeeper(file).place()).toMatchObject({
      bounds: { width: 1100, height: 720 },
      maximized: false,
    });
  });

  it('saves a change once the window stays put', () => {
    const { window, saved } = setup();
    window.setBounds({ ...start, x: 300 });
    expect(saved()).toBeUndefined();
    vi.advanceTimersByTime(500);
    expect(saved()?.bounds).toEqual({ ...start, x: 300 });
  });

  it('keeps the normal bounds while maximized', () => {
    const { window, saved } = setup();
    window.maximize();
    vi.advanceTimersByTime(500);
    expect(saved()).toEqual({
      bounds: start,
      maximized: true,
      fullScreen: false,
    });
  });

  it('follows a maximized window sent to another monitor', () => {
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
    Object.defineProperty(process, 'platform', { value: 'win32' });
    onTestFinished(() => {
      Object.defineProperty(process, 'platform', platform);
    });
    const { window, saved } = setup();
    window.maximize();
    // Windows moves the restore bounds along (Win+Shift+Right).
    window.normal = { ...start, x: 2100 };
    window.emit('move');
    vi.advanceTimersByTime(500);
    expect(saved()?.bounds).toEqual({ ...start, x: 2100 });
  });

  it('keeps the state from before a window was minimized', () => {
    const { window, keeper, saved } = setup();
    window.maximize();
    keeper.saveNow();
    window.minimized = true;
    window.maximized = false;
    window.emit('minimize');
    window.emit('close');
    expect(saved()?.maximized).toBe(true);
  });

  it('saves when the window closes, without waiting', () => {
    const { window, saved } = setup();
    window.setBounds({ ...start, y: 200 });
    window.emit('close');
    expect(saved()?.bounds).toEqual({ ...start, y: 200 });
  });

  it('saves a window that was never moved, before an update', () => {
    const { keeper, saved } = setup();
    keeper.saveNow();
    expect(saved()?.bounds).toEqual(start);
  });

  it('remembers the window last moved or focused', () => {
    const { keeper, window: first, saved } = setup();
    const second = new FakeWindow({ ...start, x: 900 });
    keeper.track(second.asWindow(), second.bounds);
    first.emit('focus');
    keeper.saveNow();
    expect(saved()?.bounds).toEqual(start);
    // Closing the other window does not overwrite it.
    second.emit('close');
    expect(saved()?.bounds).toEqual(start);
    second.emit('focus');
    keeper.saveNow();
    expect(saved()?.bounds).toEqual({ ...start, x: 900 });
  });
});
