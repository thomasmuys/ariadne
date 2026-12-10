import { sizeLabel } from '../../download-speed.ts';
import {
  isActive,
  overallPercent,
  type Download,
  type DownloadAction,
  type DownloadItemAction,
  type DownloadsState,
} from '../../browser-tabs/downloads.ts';
import type { AriadneBridge } from '../../ipc.ts';
import { button, el } from '../dom.ts';
import { errorText } from '../error-text.ts';
import { createPopoverMenu } from '../popover-menu.ts';
import { newerState } from './tab-display.ts';

export interface DownloadsMenuOptions {
  /** The button that opens the list; it shows progress while files come in. */
  toggle: HTMLButtonElement;
  /** The popover. */
  panel: HTMLElement;
  api: Pick<AriadneBridge, 'getDownloads' | 'onDownloads' | 'downloadAction'>;
  /** Opens Settings > Browser, where the folder is chosen. */
  openSettings(): void;
  /** Says a download finished, in the window's notice bar. */
  onFinished(text: string): void;
  onError(error: unknown): void;
}

export interface DownloadsMenu {
  /** Loads the list; pushed changes arrive on their own. */
  load(): void;
}

interface Row {
  item: HTMLLIElement;
  name: HTMLElement;
  line: HTMLElement;
  progress: HTMLProgressElement;
  buttons: Record<DownloadItemAction, HTMLButtonElement>;
}

/** What a row says under the file's name. */
export function downloadLine(download: Download): string {
  const { received, total, status } = download;
  const sizes =
    total > 0
      ? `${sizeLabel(received)} of ${sizeLabel(total)}`
      : sizeLabel(received);
  if (status === 'progressing') return sizes;
  if (status === 'paused') return `Paused, ${sizes}`;
  if (status === 'cancelled') return 'Cancelled';
  if (status === 'failed') return download.error ?? 'Failed';
  const done = `Done, ${sizeLabel(total)}`;
  return download.canOpen ? done : `${done}. Programs open from their folder.`;
}

/** The toggle's words: progress while files come in. */
export function toggleText(state: DownloadsState): string {
  const active = state.downloads.filter(isActive).length;
  if (active === 0) return 'Downloads';
  const percent = overallPercent(state.downloads);
  return percent === undefined ? 'Downloading…' : `Downloading ${percent}%`;
}

const ROW_BUTTONS: [DownloadItemAction, string][] = [
  ['open', 'Open'],
  ['show', 'Show in folder'],
  ['resume', 'Resume'],
  ['cancel', 'Cancel'],
  ['remove', 'Remove'],
];

/** Which of a row's buttons show for a download. */
function shown(download: Download): Record<DownloadItemAction, boolean> {
  const done = download.status === 'done';
  return {
    open: done && download.canOpen,
    show: done,
    resume: download.status === 'paused',
    cancel: isActive(download),
    remove: !isActive(download),
  };
}

function makeRow(id: string, send: (action: DownloadAction) => void): Row {
  const name = el('span', { className: 'browser-download-name' });
  const line = el('span', { className: 'browser-download-line' });
  const progress = el('progress', { max: 100 });
  const entries = ROW_BUTTONS.map(([type, text]) => {
    const made = button(text, () => send({ type, id }), {
      className: 'quiet small',
    });
    return [type, made] as const;
  });
  const buttons = Object.fromEntries(entries) as Row['buttons'];
  const actions = el(
    'div',
    { className: 'browser-download-actions' },
    ...entries.map(([, made]) => made),
  );
  const item = el('li', {}, name, line, progress, actions);
  return { item, name, line, progress, buttons };
}

/** Brings a row up to date with its download, in place. */
function showRow(row: Row, download: Download): void {
  const setText = (element: HTMLElement, text: string) => {
    if (element.textContent !== text) element.textContent = text;
  };
  setText(row.name, download.name);
  row.name.title = download.name;
  setText(row.line, downloadLine(download));
  row.progress.hidden = !isActive(download);
  if (download.total > 0) {
    row.progress.value = Math.floor((download.received / download.total) * 100);
  } else row.progress.removeAttribute('value');
  row.progress.setAttribute('aria-label', `${download.name} downloaded`);
  const visible = shown(download);
  for (const [type, text] of ROW_BUTTONS) {
    const control = row.buttons[type];
    // Moving focus off a button that hides would drop it to the page.
    if (!visible[type] && control === document.activeElement) {
      row.item.focus();
    }
    control.hidden = !visible[type];
    control.setAttribute('aria-label', `${text}, ${download.name}`);
  }
}

/** The popover's fixed parts: heading, folder, list, errors and Clear. */
function menuDom(panel: HTMLElement, openSettings: () => void) {
  const folder = el('span', { className: 'browser-download-folder' });
  const change = button('Change', openSettings, {
    className: 'quiet small',
    title: 'Choose the downloads folder in Settings',
  });
  change.setAttribute('aria-label', 'Change downloads folder in Settings');
  const list = el('ul', { className: 'browser-download-list' });
  const message = el('p', {
    className: 'browser-download-error',
    hidden: true,
  });
  message.setAttribute('role', 'alert');
  const clear = button('Clear list', () => undefined, {
    className: 'quiet small',
  });
  panel.append(
    el('p', { className: 'browser-download-label', textContent: 'Downloads' }),
    el('p', { className: 'browser-download-hint' }, folder, change),
    list,
    message,
    el('div', { className: 'browser-download-foot' }, clear),
  );
  return { folder, list, message, clear };
}

/**
 * The browser's downloads: a button in the address bar that shows progress
 * while files come in, and a popover listing this session's downloads to
 * open, show in their folder, resume or cancel. Rows are kept per download
 * and changed in place, so progress never replaces a button being pressed.
 */
export function createDownloadsMenu(
  options: DownloadsMenuOptions,
): DownloadsMenu {
  const { toggle, panel, api } = options;
  toggle.setAttribute('aria-haspopup', 'dialog');
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-controls', panel.id);
  toggle.hidden = true;
  panel.hidden = true;
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Downloads');
  const popover = createPopoverMenu({
    button: toggle,
    panel,
    // An earlier reason is stale by the time the list opens again.
    onShow: () => (parts.message.hidden = true),
  });
  const parts = menuDom(panel, () => {
    popover.hide(false);
    options.openSettings();
  });
  const rows = new Map<string, Row>();
  let state: DownloadsState | undefined;

  const send = (action: DownloadAction) => {
    parts.message.hidden = true;
    api.downloadAction(action).catch((error: unknown) => {
      parts.message.textContent = errorText(error);
      parts.message.hidden = false;
    });
  };
  parts.clear.addEventListener('click', () => {
    send({ type: 'clear' });
    // The list may empty and the popover close: keep the keyboard nearby.
    toggle.focus();
  });

  /** Says each download that finished since the last list, once. */
  function announce(previous: DownloadsState | undefined): void {
    if (!previous) return;
    for (const download of state?.downloads ?? []) {
      const before = previous.downloads.find((old) => old.id === download.id);
      if (before && isActive(before) && download.status === 'done') {
        options.onFinished(`Downloaded ${download.name}`);
      }
    }
  }

  function render(): void {
    if (!state) return;
    const { downloads } = state;
    const ids = downloads.map((download) => download.id);
    let gone = false;
    for (const [id, row] of rows) {
      if (ids.includes(id)) continue;
      row.item.remove();
      rows.delete(id);
      gone = true;
    }
    // A reason given for a row that went is about nothing on screen.
    if (gone) parts.message.hidden = true;
    // The list only grows at the top (newest first) and loses rows: new rows
    // go in before the first kept one, and kept rows never move, since
    // moving a node ends a press on it.
    let before = parts.list.firstElementChild;
    for (const download of downloads) {
      let row = rows.get(download.id);
      if (!row) {
        row = makeRow(download.id, send);
        row.item.tabIndex = -1;
        rows.set(download.id, row);
        parts.list.insertBefore(row.item, before);
      } else before = row.item.nextElementSibling;
      showRow(row, download);
    }
    parts.folder.textContent = `Saved to ${state.folder}`;
    parts.folder.title = state.folder;
    parts.clear.hidden = !downloads.some((download) => !isActive(download));
    const text = toggleText(state);
    if (toggle.textContent !== text) toggle.textContent = text;
    toggle.hidden = downloads.length === 0;
    if (toggle.hidden) popover.hide(false);
  }

  function take(next: DownloadsState): void {
    const previous = state;
    state = newerState(state, next);
    if (state === previous) return;
    announce(previous);
    render();
  }
  api.onDownloads(take);

  return {
    load: () => void api.getDownloads().then(take, options.onError),
  };
}
