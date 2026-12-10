import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_SIZE,
  parseWindowState,
  placeWindow,
  WindowStateStore,
  type WindowState,
} from './store.ts';

const primary = { x: 0, y: 0, width: 1920, height: 1040 };
/** A second monitor to the right of the primary one. */
const right = { x: 1920, y: 0, width: 2560, height: 1400 };

function state(overrides: Partial<WindowState> = {}): WindowState {
  return {
    bounds: { x: 100, y: 80, width: 1200, height: 800 },
    maximized: false,
    fullScreen: false,
    ...overrides,
  };
}

describe('placeWindow', () => {
  it('opens a first window at the default size, centred', () => {
    expect(placeWindow(undefined, [primary], primary)).toEqual({
      bounds: { x: 410, y: 160, ...DEFAULT_SIZE },
      maximized: false,
      fullScreen: false,
    });
  });

  it('opens where it was left, maximized or full screen as it was', () => {
    const saved = state({ maximized: true });
    expect(placeWindow(saved, [primary], primary)).toEqual(saved);
    const full = state({ fullScreen: true });
    expect(placeWindow(full, [primary], primary)).toEqual(full);
  });

  it('opens on the second monitor when it was left there', () => {
    const saved = state({
      bounds: { x: 2000, y: 50, width: 1600, height: 1000 },
      maximized: true,
    });
    expect(placeWindow(saved, [primary, right], primary)).toEqual(saved);
  });

  it('moves to the primary monitor when its monitor is gone', () => {
    const saved = state({
      bounds: { x: 2000, y: 50, width: 1600, height: 1000 },
      maximized: true,
    });
    expect(placeWindow(saved, [primary], primary)).toEqual({
      bounds: { x: 160, y: 20, width: 1600, height: 1000 },
      maximized: true,
      fullScreen: false,
    });
  });

  it('shrinks a window that no longer fits on the primary monitor', () => {
    const saved = state({
      bounds: { x: 2000, y: 0, width: 2560, height: 1400 },
    });
    expect(placeWindow(saved, [primary], primary).bounds).toEqual(primary);
  });

  it('keeps a window half off screen while its title bar can be grabbed', () => {
    const saved = state({
      bounds: { x: -600, y: 200, width: 1200, height: 800 },
    });
    expect(placeWindow(saved, [primary], primary)).toEqual(saved);
  });

  it('keeps a window across two monitors where it was', () => {
    const saved = state({
      bounds: { x: 1500, y: 100, width: 1200, height: 800 },
    });
    expect(placeWindow(saved, [primary, right], primary)).toEqual(saved);
  });

  it('shrinks a window onto the monitor it mostly lies on', () => {
    const small = { x: 1920, y: 0, width: 1280, height: 680 };
    const saved = state({
      bounds: { x: 1800, y: 0, width: 1800, height: 1000 },
    });
    expect(placeWindow(saved, [primary, small], primary).bounds).toEqual(small);
  });

  it('recentres a window whose title bar is above every screen', () => {
    const saved = state({
      bounds: { x: 100, y: -500, width: 1200, height: 800 },
    });
    expect(placeWindow(saved, [primary], primary).bounds).toEqual({
      x: 360,
      y: 120,
      width: 1200,
      height: 800,
    });
  });

  it('fits a window to a monitor whose resolution went down', () => {
    const small = { x: 0, y: 0, width: 1280, height: 680 };
    const saved = state({
      bounds: { x: 300, y: 100, width: 1800, height: 1000 },
    });
    expect(placeWindow(saved, [small], small).bounds).toEqual(small);
  });

  it('works with a monitor left of or above the primary one', () => {
    const left = { x: -1920, y: -200, width: 1920, height: 1040 };
    const saved = state({
      bounds: { x: -1500, y: -100, width: 1000, height: 700 },
    });
    expect(placeWindow(saved, [primary, left], primary)).toEqual(saved);
  });
});

describe('parseWindowState', () => {
  it('reads what the store writes', () => {
    expect(parseWindowState(JSON.parse(JSON.stringify(state())))).toEqual(
      state(),
    );
  });

  it('rounds fractional bounds', () => {
    const parsed = parseWindowState({
      bounds: { x: 10.4, y: 10.6, width: 800.5, height: 600 },
    });
    expect(parsed?.bounds).toEqual({ x: 10, y: 11, width: 801, height: 600 });
  });

  it.each([
    undefined,
    null,
    'maximized',
    {},
    { bounds: { x: 0, y: 0, width: 800 } },
    { bounds: { x: 0, y: 0, width: '800', height: 600 } },
    { bounds: { x: Number.NaN, y: 0, width: 800, height: 600 } },
    { bounds: { x: 1e9, y: 0, width: 800, height: 600 } },
    { bounds: { x: 0, y: 0, width: 50, height: 600 } },
  ])('refuses %j', (data) => {
    expect(parseWindowState(data)).toBeUndefined();
  });

  it('treats anything but true as not maximized', () => {
    const parsed = parseWindowState({
      bounds: state().bounds,
      maximized: 'yes',
      fullScreen: 1,
    });
    expect(parsed).toMatchObject({ maximized: false, fullScreen: false });
  });
});

describe('WindowStateStore', () => {
  const dirs: string[] = [];
  function file(): string {
    const dir = mkdtempSync(join(tmpdir(), 'window-state-'));
    dirs.push(dir);
    return join(dir, 'nested', 'window-state.json');
  }
  afterEach(() => {
    for (const dir of dirs.splice(0))
      rmSync(dir, { recursive: true, force: true });
  });

  it('has nothing until a state is saved', () => {
    expect(new WindowStateStore(file()).get()).toBeUndefined();
  });

  it('keeps the last state saved', () => {
    const path = file();
    new WindowStateStore(path).set(state());
    new WindowStateStore(path).set(state({ maximized: true }));
    expect(new WindowStateStore(path).get()).toEqual(
      state({ maximized: true }),
    );
  });

  it('ignores a broken file', () => {
    const path = file();
    new WindowStateStore(path).set(state());
    writeFileSync(path, '{"bounds":');
    expect(new WindowStateStore(path).get()).toBeUndefined();
  });
});
