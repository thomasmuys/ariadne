import { readJsonFile, writeJsonFile } from '../json-file.ts';

/** A window's or a screen's area, in device-independent pixels. */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** How the main window was left: its normal bounds and how it was shown. */
export interface WindowState {
  /** The bounds it has when neither maximized nor full screen. */
  bounds: Rect;
  maximized: boolean;
  fullScreen: boolean;
}

/** The size a window opens at the first time. */
export const DEFAULT_SIZE = { width: 1100, height: 720 } as const;
/** The smallest window worth restoring; anything smaller is a broken file. */
const MIN_SIZE = { width: 400, height: 300 } as const;
/** Coordinates beyond this are not from any real screen arrangement. */
const MAX_COORDINATE = 100_000;
/** How much of the title bar must be on a screen to grab and move it. */
const GRAB = { width: 100, height: 20 } as const;

function isCoordinate(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    Math.abs(value) <= MAX_COORDINATE
  );
}

function parseRect(value: unknown): Rect | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const { x, y, width, height } = value as Partial<Record<keyof Rect, unknown>>;
  if (![x, y, width, height].every(isCoordinate)) return undefined;
  const rect = { x, y, width, height } as Rect;
  if (rect.width < MIN_SIZE.width || rect.height < MIN_SIZE.height) {
    return undefined;
  }
  return {
    x: Math.round(rect.x),
    y: Math.round(rect.y),
    width: Math.round(rect.width),
    height: Math.round(rect.height),
  };
}

/** A saved state read back from disk; undefined when it is not one. */
export function parseWindowState(data: unknown): WindowState | undefined {
  if (typeof data !== 'object' || data === null) return undefined;
  const saved = data as Partial<Record<keyof WindowState, unknown>>;
  const bounds = parseRect(saved.bounds);
  if (!bounds) return undefined;
  return {
    bounds,
    maximized: saved.maximized === true,
    fullScreen: saved.fullScreen === true,
  };
}

function overlap(a: Rect, b: Rect): { width: number; height: number } {
  return {
    width: Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x),
    height: Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y),
  };
}

/** Whether enough of the window's title bar lies on `screen` to drag it. */
function grabbable(bounds: Rect, screen: Rect): boolean {
  const titleBar = { ...bounds, height: Math.min(bounds.height, 40) };
  const shared = overlap(titleBar, screen);
  return (
    shared.width >= Math.min(GRAB.width, bounds.width) &&
    shared.height >= GRAB.height
  );
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(value, max));
}

/** `bounds` shrunk to fit `screen` and moved onto it where it spills over. */
function fitInside(bounds: Rect, screen: Rect): Rect {
  const width = Math.min(bounds.width, screen.width);
  const height = Math.min(bounds.height, screen.height);
  return {
    width,
    height,
    x: clamp(bounds.x, screen.x, screen.x + screen.width - width),
    y: clamp(bounds.y, screen.y, screen.y + screen.height - height),
  };
}

/** How much of `bounds` lies on `screen`, in square pixels. */
function area(bounds: Rect, screen: Rect): number {
  const shared = overlap(bounds, screen);
  return Math.max(0, shared.width) * Math.max(0, shared.height);
}

function centred(size: { width: number; height: number }, screen: Rect): Rect {
  const width = Math.min(size.width, screen.width);
  const height = Math.min(size.height, screen.height);
  return {
    width,
    height,
    x: screen.x + Math.round((screen.width - width) / 2),
    y: screen.y + Math.round((screen.height - height) / 2),
  };
}

/**
 * Where to open the window: the saved bounds as they were while its title
 * bar is on a screen (shrunk onto that screen when bigger than it), or, when
 * that screen is gone or the window would be out of reach, the same size
 * centred on the primary screen. `screens` are the work
 * areas of the screens attached now.
 */
export function placeWindow(
  saved: WindowState | undefined,
  screens: readonly Rect[],
  primary: Rect,
): WindowState {
  if (!saved) {
    return {
      bounds: centred(DEFAULT_SIZE, primary),
      maximized: false,
      fullScreen: false,
    };
  }
  const { bounds } = saved;
  // The screen it mostly lies on, of those it can still be dragged on.
  const screen = screens
    .filter((each) => grabbable(bounds, each))
    .sort((a, b) => area(bounds, b) - area(bounds, a))[0];
  if (!screen) return { ...saved, bounds: centred(bounds, primary) };
  const fits = bounds.width <= screen.width && bounds.height <= screen.height;
  // Left as it was, even across two monitors or partly off screen.
  return { ...saved, bounds: fits ? bounds : fitInside(bounds, screen) };
}

/** The main window's last state, kept as JSON in the app's data folder. */
export class WindowStateStore {
  readonly #file: string;

  constructor(file: string) {
    this.#file = file;
  }

  get(): WindowState | undefined {
    return parseWindowState(readJsonFile(this.#file));
  }

  set(state: WindowState): void {
    writeJsonFile(this.#file, state);
  }
}
