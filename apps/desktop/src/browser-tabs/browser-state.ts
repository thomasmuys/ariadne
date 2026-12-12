import type { CertificateError } from './certificate-error.ts';
import { isProfileId } from './profiles.ts';
import {
  MAX_CREDENTIAL_LENGTH,
  type Credentials,
  type SignInPrompt,
} from './site-sign-in.ts';
import type { PermissionPrompt, PromptAnswer } from './site-permissions.ts';
import type { ZoomChange } from './zoom.ts';

/**
 * What crosses between the main process and a window about browser tabs.
 * Pure: the renderer imports its types, main parses what windows send.
 */

/** Longest site name kept, as DNS allows. */
export const MAX_SITE_LENGTH = 253;

/** The host name shared by a site's sound and zoom rules. */
export function siteOf(url: string): string | undefined {
  try {
    const { protocol, hostname } = new URL(url);
    if (protocol !== 'http:' && protocol !== 'https:') return undefined;
    return hostname && hostname.length <= MAX_SITE_LENGTH
      ? hostname
      : undefined;
  } catch {
    return undefined;
  }
}

/** One web tab as the window shows it. */
export interface BrowserTab {
  id: string;
  /** The page's address, or '' for a new tab that has not loaded anything. */
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  /** Why the page did not load, until the next load starts. */
  error: string | undefined;
  /** The error is the site's certificate, which can't be trusted. */
  certificate: CertificateError | undefined;
  /** An agent opened it; the tab row says so, so the user can watch. */
  byAgent: boolean;
  /** The id of the profile whose cookies and sign-ins the page uses. */
  profile: string;
  /** How far the page is zoomed, in percent; 100 unless its site was zoomed. */
  zoom: number;
  /** What the latest find in the page found, until it stops or the page changes. */
  found: FoundInPage | undefined;
  /** What the page asks to use, shown on a bar until the user answers. */
  permission: PermissionPrompt | undefined;
  /** A site asks for a user name and password, on a bar until the user answers. */
  signIn: SignInPrompt | undefined;
  /** Pinned: small, kept before the other tabs, reopened at the next start. */
  pinned: boolean;
  /**
   * The id of the tab's page (its `webContents`) once it has one, which
   * browser extensions know the tab by.
   */
  pageId: number | undefined;
  /** Its page was freed after it went unused; it loads again when shown. */
  asleep: boolean;
  /** Its page plays sound now, muted or not. */
  audible: boolean;
  /** Its page's sound is off, until the user turns it on again. */
  muted: boolean;
  /** A remembered mute for this host, even if this tab was unmuted. */
  siteMuted?: boolean;
}

/** Matches of a find in a page: the one selected (from 1) and how many. */
export interface FoundInPage {
  /** What was looked for, so a window can tell an older find's matches. */
  text: string;
  active: number;
  matches: number;
}

/** A window's tabs. `version` grows with every change, so a window keeps the newest. */
export interface BrowserState {
  version: number;
  tabs: BrowserTab[];
  activeId: string | undefined;
  /** Tabs picked together in the strip, including the active one. */
  selected?: string[];
  /** Tabs the user closed that can open again, the newest first; none if left out. */
  closed?: ClosedTabEntry[];
}

/** A closed tab as a new tab lists it: the page it showed when it closed. */
export interface ClosedTabEntry {
  id: string;
  profile: string;
  url: string;
  title: string;
}

/** Where the active tab's page goes, in the window's CSS pixels. */
export interface ViewBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** What a window asks of its tabs. */
export type BrowserAction =
  /** A new tab, in `profile` or else the one `profileForNewTab` picks. */
  | { type: 'open'; text?: string; profile?: string }
  | { type: 'navigate'; id: string; text: string }
  /**
   * Opens closed tab `closed` again; in place of tab `id`, a new tab that
   * shows nothing yet, when given.
   */
  | { type: 'reopen'; closed: string; id?: string }
  | { type: 'mute-site' | 'unmute-site'; id: string; site: string }
  | { type: TabActionType; id: string }
  /**
   * Finds `text` in the tab's page: forward or back, and `again` to step
   * to the next match of the same text rather than start over.
   */
  | { type: 'find'; id: string; text: string; forward: boolean; again: boolean }
  /** Ends a find; `focusPage` hands the keyboard back to the page. */
  | { type: 'stop-find'; id: string; focusPage: boolean }
  | { type: 'zoom'; id: string; change: ZoomChange }
  /**
   * Moves a dropped tab before or `after` tab `over`, if both are pinned or
   * both not. Named by id, so tabs that opened or closed meanwhile don't matter.
   */
  | { type: 'move'; id: string; over: string; after: boolean }
  /**
   * Opens the tab's right-click menu: at the pointer, or at `at` (window
   * coordinates) when a key opened it.
   */
  | { type: 'tab-menu'; id: string; at?: { x: number; y: number } }
  /**
   * The user's answer to the tab's question `prompt` (`PermissionPrompt.id`),
   * with the screen or window picked when it asks to share one.
   */
  | {
      type: 'permission';
      id: string;
      prompt: string;
      answer: PromptAnswer;
      source?: string;
    }
  /**
   * Signs in to the tab's sign-in request `prompt` (`SignInPrompt.id`) with
   * `credentials`, or cancels it without them.
   */
  | { type: 'sign-in'; id: string; prompt: string; credentials?: Credentials }
  /**
   * Where the browser view is: `shown` while it is the window's current
   * view, `bounds` undefined while something covers the page or the active
   * tab shows no page.
   */
  | { type: 'layout'; shown: boolean; bounds?: ViewBounds };

/** What to clip from a tab's page: the text selected in it, or its article. */
export type ClipMode = 'selection' | 'article';

/** A window asks for a clip from one of its tabs. */
export interface ClipRequest {
  id: string;
  mode: ClipMode;
}

/** What a tab's page gave for a clip, as untrusted Markdown. */
export interface PageClip {
  url: string;
  title: string;
  /** Empty when there was nothing to clip, such as no selection. */
  markdown: string;
  /** Part of the content was left out: the page is too long for one clip. */
  truncated: boolean;
}

/** Longest address or search a window may send; longer text is cut. */
export const MAX_ADDRESS_LENGTH = 2048;
/** Longest text a find may look for; longer text is cut. */
export const MAX_FIND_LENGTH = 500;

const TAB_ACTIONS = [
  'back',
  'forward',
  'reload',
  'stop',
  'close',
  'select',
  /** Selects a tab and gives its page the keyboard, as search does. */
  'show',
  'toggle-tab',
  'select-range',
  'mute',
  'unmute',
] as const;
/** Actions on one tab. */
export type TabActionType = (typeof TAB_ACTIONS)[number];

const isTabActionType = (type: string): type is TabActionType =>
  (TAB_ACTIONS as readonly string[]).includes(type);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const isId = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 64;

const pixels = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value)
    ? Math.round(value)
    : undefined;

function parseBounds(value: unknown): ViewBounds | undefined {
  if (!isRecord(value)) return undefined;
  const x = pixels(value.x);
  const y = pixels(value.y);
  const width = pixels(value.width);
  const height = pixels(value.height);
  if (x === undefined || y === undefined || !width || !height) return undefined;
  if (width < 0 || height < 0) return undefined;
  return { x, y, width, height };
}

const OPENS = new Set(['open', 'navigate', 'reopen']);

/** A new tab, an address for a tab, or a closed tab opened again. */
function parseOpen(
  type: string,
  value: Record<string, unknown>,
): BrowserAction | undefined {
  const { id, text } = value;
  if (type === 'open') {
    return {
      type,
      ...(typeof text === 'string'
        ? { text: text.slice(0, MAX_ADDRESS_LENGTH) }
        : {}),
      ...(isProfileId(value.profile) ? { profile: value.profile } : {}),
    };
  }
  if (type === 'navigate') {
    if (!isId(id) || typeof text !== 'string') return undefined;
    return { type, id, text: text.slice(0, MAX_ADDRESS_LENGTH) };
  }
  if (!isId(value.closed)) return undefined;
  const reopen = { type: 'reopen', closed: value.closed } as const;
  return isId(id) ? { ...reopen, id } : reopen;
}

/** A window's message as a `BrowserAction`, or undefined when it is not one. */
export function parseBrowserAction(value: unknown): BrowserAction | undefined {
  if (!isRecord(value) || typeof value.type !== 'string') return undefined;
  const { type, id } = value;
  if (OPENS.has(type)) return parseOpen(type, value);
  if (type === 'layout') {
    if (typeof value.shown !== 'boolean') return undefined;
    const bounds = parseBounds(value.bounds);
    return bounds
      ? { type, shown: value.shown, bounds }
      : { type, shown: value.shown };
  }
  if (!isId(id)) return undefined;
  if (type === 'mute-site' || type === 'unmute-site') {
    const { site } = value;
    return typeof site === 'string' &&
      site.length <= MAX_SITE_LENGTH &&
      siteOf(`https://${site}/`) === site
      ? { type, id, site }
      : undefined;
  }
  if (isTabActionType(type)) return { type, id };
  return parsePageAction(type, id, value);
}

/** A find, zoom or permission answer in one tab's page. */
function parsePageAction(
  type: string,
  id: string,
  value: Record<string, unknown>,
): BrowserAction | undefined {
  const { text, forward, again, focusPage, change } = value;
  if (type === 'find') {
    if (typeof text !== 'string' || !text) return undefined;
    if (typeof forward !== 'boolean' || typeof again !== 'boolean') {
      return undefined;
    }
    return { type, id, text: text.slice(0, MAX_FIND_LENGTH), forward, again };
  }
  if (type === 'stop-find') {
    return typeof focusPage === 'boolean' ? { type, id, focusPage } : undefined;
  }
  if (
    type === 'zoom' &&
    (change === 'in' || change === 'out' || change === 'reset')
  ) {
    return { type, id, change };
  }
  if (type === 'permission') return parsePermissionAnswer(id, value);
  if (type === 'sign-in') return parseSignIn(id, value);
  return parseTabPlace(type, id, value);
}

/** A tab's move or its right-click menu. */
function parseTabPlace(
  type: string,
  id: string,
  { over, after, at }: Record<string, unknown>,
): BrowserAction | undefined {
  if (type === 'move') {
    return isId(over) && typeof after === 'boolean'
      ? { type, id, over, after }
      : undefined;
  }
  if (type !== 'tab-menu') return undefined;
  if (at === undefined) return { type, id };
  if (!isRecord(at)) return undefined;
  const x = pixels(at.x);
  const y = pixels(at.y);
  return x === undefined || y === undefined
    ? undefined
    : { type, id, at: { x, y } };
}

/** The user's answer to a tab's permission question. */
function parsePermissionAnswer(
  id: string,
  { prompt, answer, source }: Record<string, unknown>,
): BrowserAction | undefined {
  if (!isId(prompt)) return undefined;
  if (answer !== 'allow' && answer !== 'block' && answer !== 'dismiss') {
    return undefined;
  }
  if (source === undefined) return { type: 'permission', id, prompt, answer };
  return isId(source)
    ? { type: 'permission', id, prompt, answer, source }
    : undefined;
}

const isCredential = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= MAX_CREDENTIAL_LENGTH;

/** The user's answer to a tab's sign-in request: what they typed, or cancel. */
function parseSignIn(
  id: string,
  { prompt, credentials }: Record<string, unknown>,
): BrowserAction | undefined {
  if (!isId(prompt)) return undefined;
  if (credentials === undefined) return { type: 'sign-in', id, prompt };
  if (!isRecord(credentials)) return undefined;
  const { user, password } = credentials;
  if (!isCredential(user) || !isCredential(password)) return undefined;
  return { type: 'sign-in', id, prompt, credentials: { user, password } };
}

/** A window's clip request, or undefined when it is not one. */
export function parseClipRequest(value: unknown): ClipRequest | undefined {
  if (!isRecord(value) || !isId(value.id)) return undefined;
  const { id, mode } = value;
  return mode === 'selection' || mode === 'article' ? { id, mode } : undefined;
}

/** A site mute names its host; no other action does. */
export function isSiteMute(
  action: BrowserAction,
): action is Extract<BrowserAction, { type: 'mute-site' | 'unmute-site' }> {
  return action.type === 'mute-site' || action.type === 'unmute-site';
}
