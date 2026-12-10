import type { HostEvent, RpcInput, RpcResult } from '@ariadne/contracts';
import type { HostConnectionState } from './host-client.ts';
import type { UpdateState } from './update-state.ts';
import type {
  CaptureShortcutState,
  SetCaptureShortcutResult,
} from './capture-shortcut.ts';
import type { ThemeSource } from './theme.ts';
import type {
  BrowserAction,
  BrowserState,
  ClipRequest,
  PageClip,
} from './browser-tabs/browser-state.ts';

/** Channel on which the main process sends `HostConnectionState` to windows. */
export const HOST_STATE_CHANNEL = 'ariadne:host-state';
/** Channel a window uses to ask for the current state. */
export const GET_HOST_STATE_CHANNEL = 'ariadne:get-host-state';
/** Channel a window uses to call a host method through the main process. */
export const RPC_CHANNEL = 'ariadne:rpc';
/** Main asks a closing window to save pending edits; the window answers on FLUSHED. */
export const FLUSH_CHANNEL = 'ariadne:flush';
export const FLUSHED_CHANNEL = 'ariadne:flushed';
/** Opens a web link in the default browser. */
export const OPEN_EXTERNAL_CHANNEL = 'ariadne:open-external';
/** Asks the user to choose folders on disk, for a project to link. */
export const PICK_FOLDERS_CHANNEL = 'ariadne:pick-folders';
/** Shows a project's linked folder in the system file manager. */
export const OPEN_FOLDER_CHANNEL = 'ariadne:open-folder';
/** A window tells main which pages it has open. */
export const WATCH_PAGES_CHANNEL = 'ariadne:watch-pages';
/** A window tells main which agent runs it shows. */
export const WATCH_RUNS_CHANNEL = 'ariadne:watch-runs';
/** Main passes on changes made elsewhere (`HostEvent`). */
export const HOST_EVENT_CHANNEL = 'ariadne:host-event';
/** The quick capture window is done and should hide. */
export const CLOSE_CAPTURE_CHANNEL = 'ariadne:close-capture';

/** An app window opens the quick capture window. */
export const OPEN_CAPTURE_CHANNEL = 'ariadne:open-capture';
/** Main sends `CaptureShortcutState` to windows when the hotkey changes. */
export const CAPTURE_SHORTCUT_CHANNEL = 'ariadne:capture-shortcut';
export const GET_CAPTURE_SHORTCUT_CHANNEL = 'ariadne:get-capture-shortcut';
/** A window picks another quick capture hotkey, or null to turn it off. */
export const SET_CAPTURE_SHORTCUT_CHANNEL = 'ariadne:set-capture-shortcut';

/** Main sends the chosen `ThemeSource` to windows when it changes. */
export const THEME_CHANNEL = 'ariadne:theme';
export const GET_THEME_CHANNEL = 'ariadne:get-theme';
/** A window picks Light, Dark or Follow system. */
export const SET_THEME_CHANNEL = 'ariadne:set-theme';

/** Main sends `UpdateState` to windows; undefined state means no updates here. */
export const UPDATE_STATE_CHANNEL = 'ariadne:update-state';
export const GET_UPDATE_STATE_CHANNEL = 'ariadne:get-update-state';
/** A window asks to check for updates (`'check'`) or to update now (`'update'`). */
export const UPDATE_ACTION_CHANNEL = 'ariadne:update-action';
/** A window stores the GitHub token for updates. */
export const UPDATE_TOKEN_CHANNEL = 'ariadne:update-token';

/** A window asks for its web tabs' `BrowserState`; main pushes changes on STATE. */
export const GET_BROWSER_STATE_CHANNEL = 'ariadne:get-browser-state';
export const BROWSER_STATE_CHANNEL = 'ariadne:browser-state';
/** A window sends a `BrowserAction` to its tabs. */
export const BROWSER_ACTION_CHANNEL = 'ariadne:browser-action';
/** Main asks a window to put the cursor in its address bar (Ctrl+L, Ctrl+T). */
export const BROWSER_FOCUS_ADDRESS_CHANNEL = 'ariadne:browser-focus-address';
/** A window reads a clip (`ClipRequest`) from one of its tabs' pages. */
export const BROWSER_CLIP_CHANNEL = 'ariadne:browser-clip';

/** Host methods a window may call. Everything else stays in the main process. */
export const RENDERER_METHODS = [
  'pages.list',
  'pages.create',
  'pages.createFromTemplate',
  'pages.setTemplate',
  'pages.rename',
  'pages.move',
  'pages.delete',
  'pages.listTrash',
  'pages.untrash',
  'pages.deleteForever',
  'pages.emptyTrash',
  'pages.load',
  'pages.update',
  'pages.search',
  'search.meaning',
  'pages.links',
  'pages.history',
  'pages.version',
  'pages.restore',
  'daily.list',
  'daily.open',
  'tasks.list',
  'tasks.create',
  'tasks.rename',
  'tasks.move',
  'tasks.delete',
  'tasks.setFields',
  'taskLabels.list',
  'taskLabels.create',
  'taskLabels.update',
  'taskLabels.delete',
  'sprints.list',
  'sprints.create',
  'sprints.update',
  'sprints.close',
  'sprints.delete',
  'tasks.load',
  'tasks.update',
  'projects.list',
  'projects.create',
  'projects.update',
  'projects.addFolder',
  'projects.removeFolder',
  'projects.delete',
  'inbox.add',
  'shortcuts.list',
  'shortcuts.star',
  'shortcuts.opened',
  'tasks.mentions',
  'tasks.markdown',
  'tasks.codeLinks',
  'timeEntries.list',
  'timeEntries.running',
  'timeEntries.start',
  'timeEntries.stop',
  'timeEntries.add',
  'timeEntries.update',
  'timeEntries.delete',
  'files.upload',
  'links.preview',
  'clips.link',
  'clips.text',
  'ai.providers',
  'ai.setKey',
  'ai.chat',
  'ai.cancel',
  'comments.list',
  'comments.create',
  'comments.reply',
  'comments.resolve',
  'comments.delete',
  // Agent runs. `runs.watch` stays in main: it replaces the list of the
  // connection all windows share (see run-watch.ts).
  'runs.list',
  'runs.get',
  'runs.models',
  'runs.start',
  'runs.reply',
  'runs.stop',
  'runs.answer',
  'runs.review',
  'runs.accept',
  'runs.discard',
  'runs.queueLimit',
  'runs.setQueueLimit',
  'conversations.list',
  'conversations.get',
  'conversations.send',
  'conversations.stop',
  'conversations.rename',
  'conversations.delete',
  'conversations.undo',
  'conversations.answerMemory',
  'memory.open',
] as const;
export type RendererMethod = (typeof RENDERER_METHODS)[number];

export function isRendererMethod(method: unknown): method is RendererMethod {
  return (RENDERER_METHODS as readonly unknown[]).includes(method);
}

/** The only host methods the quick capture window may call. */
export const CAPTURE_METHODS = ['tasks.create', 'inbox.add'] as const;
export type CaptureMethod = (typeof CAPTURE_METHODS)[number];

export function isCaptureMethod(method: unknown): method is CaptureMethod {
  return (CAPTURE_METHODS as readonly unknown[]).includes(method);
}

/**
 * Whether a frame may call `method`: an app window any renderer method, the
 * capture window only the capture methods, anything else nothing.
 */
export function mayCall(
  frame: 'app' | 'capture' | 'other',
  method: unknown,
): method is RendererMethod {
  if (frame === 'app') return isRendererMethod(method);
  if (frame === 'capture') return isCaptureMethod(method);
  return false;
}

/** What the preload exposes to the renderer as `window.ariadne`. */
export interface AriadneBridge {
  getHostState(): Promise<HostConnectionState>;
  onHostState(listener: (state: HostConnectionState) => void): () => void;
  call<M extends RendererMethod>(
    method: M,
    params?: RpcInput<M>,
  ): Promise<RpcResult<M>>;
  /**
   * Registers the function that saves pending edits before the window closes.
   * It resolves to false when some edits could not be saved.
   */
  onFlushRequest(flush: () => Promise<boolean>): void;
  /** Opens an http(s) link in the default browser. */
  openExternal(url: string): Promise<void>;
  /** Asks the user to choose folders; resolves to [] when they cancel. */
  pickFolders(): Promise<string[]>;
  /** Shows a folder some project links in the system file manager. */
  openFolder(path: string): Promise<void>;
  /** Asks to hear about changes to these pages made by other clients. */
  watchPages(ids: readonly string[]): void;
  /** Asks for the events of these agent runs as they happen. */
  watchRuns(ids: readonly string[]): void;
  /** Calls `listener` for changes made elsewhere. Returns an unsubscribe function. */
  onHostEvent(listener: (event: HostEvent) => void): () => void;
  /** Hides the quick capture window. Only that window may call it. */
  closeCapture(): void;
  /** Opens the quick capture window from inside the app. */
  openCapture(): void;
  /** The quick capture hotkey and whether Ariadne holds it. */
  getCaptureShortcut(): Promise<CaptureShortcutState>;
  onCaptureShortcut(
    listener: (state: CaptureShortcutState) => void,
  ): () => void;
  /** Switches the hotkey, or turns it off with null; keeps the old one on failure. */
  setCaptureShortcut(
    accelerator: string | null,
  ): Promise<SetCaptureShortcutResult>;
  /** The chosen colour theme; the window's CSS follows it on its own. */
  getTheme(): Promise<ThemeSource>;
  onTheme(listener: (theme: ThemeSource) => void): () => void;
  setTheme(theme: ThemeSource): Promise<void>;
  /** The update flow's state, or undefined where this build cannot update. */
  getUpdateState(): Promise<UpdateState | undefined>;
  onUpdateState(listener: (state: UpdateState) => void): () => void;
  /** Checks for a newer build now. */
  checkForUpdates(): Promise<void>;
  /** Downloads and installs the available build, then restarts. */
  updateNow(): Promise<void>;
  /** Stores the GitHub token updates need; rejects one that is not valid. */
  setUpdateToken(token: string): Promise<void>;
  /** This window's web tabs. */
  getBrowserState(): Promise<BrowserState>;
  onBrowserState(listener: (state: BrowserState) => void): () => void;
  /** Opens, closes, steers or places this window's web tabs. */
  browserAction(action: BrowserAction): Promise<void>;
  /** Called when a key pressed in a web page asks for the address bar. */
  onBrowserFocusAddress(listener: () => void): () => void;
  /** Reads the text selected in a tab's page, or its article, to clip it. */
  readClip(request: ClipRequest): Promise<PageClip>;
}
