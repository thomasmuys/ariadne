import type { ContextMenuParams, MenuItemConstructorOptions } from 'electron';
import { SEARCH_URL, webUrl } from './address.ts';
import { MAX_ADDRESS_LENGTH } from './browser-state.ts';

/** Most spelling suggestions shown; Chromium sends a few more at times. */
const MAX_SUGGESTIONS = 5;
/** Longest piece of the selection shown in "Search DuckDuckGo for …". */
const MAX_SHOWN_SELECTION = 30;
/** Longest selection searched, in characters; pages can select a whole book. */
const MAX_SEARCH_LENGTH = 1000;

/** What the page asked a menu for, as far as the menu reads it. */
export type MenuParams = Pick<
  ContextMenuParams,
  | 'x'
  | 'y'
  | 'linkURL'
  | 'srcURL'
  | 'pageURL'
  | 'mediaType'
  | 'hasImageContents'
  | 'isEditable'
  | 'selectionText'
  | 'misspelledWord'
  | 'dictionarySuggestions'
  | 'editFlags'
>;

/** An edit command Chromium runs in the page's focused field. */
export type EditCommand = 'cut' | 'copy' | 'paste' | 'selectAll';

/** What a right-click menu item does. */
export type PageMenuAction =
  | { type: 'open-tab'; url: string; background: boolean }
  | { type: 'copy-text'; text: string }
  | { type: 'copy-image'; x: number; y: number }
  | { type: 'save-image'; url: string }
  | { type: 'edit'; command: EditCommand }
  | { type: 'replace-misspelling'; word: string }
  | { type: 'add-to-dictionary'; word: string }
  | { type: 'go'; step: 'back' | 'forward' | 'reload' }
  /** The system's print dialog. */
  | { type: 'print' }
  /** A PDF of the page in the downloads folder. */
  | { type: 'save-pdf' }
  | { type: 'inspect'; x: number; y: number };

export interface PageMenuItem {
  label: string;
  action: PageMenuAction;
  enabled?: boolean;
  /** The key shown beside it; the menu never registers it. */
  accelerator?: string;
}

/** A menu item, or a line between groups. */
export type PageMenuEntry = PageMenuItem | 'separator';

/** What the menu needs to know about the tab that was right-clicked. */
export interface MenuTab {
  canGoBack: boolean;
  canGoForward: boolean;
  /** Agents' tabs may not download, so they get no Save image or Save as PDF. */
  byAgent: boolean;
}

/**
 * The right-click menu for a spot in a web page, in groups as Chromium's
 * own: spelling, link, image, selected text or text field, else the page,
 * and Inspect last.
 */
export function pageMenu(params: MenuParams, tab: MenuTab): PageMenuEntry[] {
  const groups = [
    spellingItems(params),
    linkItems(params),
    imageItems(params, tab),
    params.isEditable ? editItems(params) : selectionItems(params),
  ].filter((group) => group.length > 0);
  if (groups.length === 0) groups.push(pageItems(params, tab));
  groups.push([
    { label: 'Inspect', action: { type: 'inspect', x: params.x, y: params.y } },
  ]);
  return groups.flatMap((group, at) =>
    at === 0 ? group : ['separator' as const, ...group],
  );
}

function spellingItems(params: MenuParams): PageMenuItem[] {
  const word = params.misspelledWord;
  if (!params.isEditable || !word) return [];
  const suggestions = params.dictionarySuggestions.slice(0, MAX_SUGGESTIONS);
  const replace = suggestions.map((suggestion): PageMenuItem => ({
    label: suggestion,
    action: { type: 'replace-misspelling', word: suggestion },
  }));
  return [
    ...(replace.length > 0
      ? replace
      : [
          {
            label: 'No spelling suggestions',
            action: { type: 'replace-misspelling', word },
            enabled: false,
          } satisfies PageMenuItem,
        ]),
    { label: 'Add to dictionary', action: { type: 'add-to-dictionary', word } },
  ];
}

function linkItems({ linkURL }: MenuParams): PageMenuItem[] {
  // A page can link a huge `data:` address; that is not worth a copy.
  if (!linkURL || linkURL.length > MAX_ADDRESS_LENGTH) return [];
  const url = webUrl(linkURL);
  const open: PageMenuItem[] = url
    ? [
        {
          label: 'Open link in new tab',
          action: { type: 'open-tab', url, background: false },
        },
        {
          label: 'Open link in background tab',
          action: { type: 'open-tab', url, background: true },
        },
      ]
    : [];
  return [
    ...open,
    {
      label: 'Copy link address',
      action: { type: 'copy-text', text: linkURL },
    },
  ];
}

function imageItems(params: MenuParams, tab: MenuTab): PageMenuItem[] {
  if (params.mediaType !== 'image') return [];
  const url = webUrl(params.srcURL);
  const items: PageMenuItem[] = [];
  if (url) {
    items.push({
      label: 'Open image in new tab',
      action: { type: 'open-tab', url, background: false },
    });
  }
  items.push({
    label: 'Copy image',
    action: { type: 'copy-image', x: params.x, y: params.y },
    enabled: params.hasImageContents,
  });
  if (url && !tab.byAgent) {
    items.push({ label: 'Save image', action: { type: 'save-image', url } });
  }
  return items;
}

function selectionItems({ selectionText }: MenuParams): PageMenuItem[] {
  // A cut can split a surrogate pair, and pages can hold lone ones, which
  // `encodeURIComponent` throws on.
  const query = selectionText.slice(0, MAX_SEARCH_LENGTH).toWellFormed().trim();
  if (!query) return [];
  return [
    {
      label: 'Copy',
      action: { type: 'edit', command: 'copy' },
      accelerator: 'CmdOrCtrl+C',
    },
    {
      label: `Search DuckDuckGo for “${shownSelection(query)}”`,
      action: {
        type: 'open-tab',
        url: SEARCH_URL + encodeURIComponent(query),
        background: false,
      },
    },
  ];
}

/** The start of the selection on one line, cut short with an ellipsis. */
function shownSelection(query: string): string {
  const line = query
    .slice(0, MAX_SHOWN_SELECTION * 2)
    .replace(/\s+/g, ' ')
    // Bidi overrides and other invisible marks would garble the label.
    .replace(/[\p{Cc}\p{Cf}]/gu, '');
  return line.length > MAX_SHOWN_SELECTION
    ? `${line
        .slice(0, MAX_SHOWN_SELECTION - 1)
        .toWellFormed()
        .trimEnd()}…`
    : line;
}

function editItems({ editFlags }: MenuParams): PageMenuItem[] {
  const edit = (
    label: string,
    command: EditCommand,
    enabled: boolean,
    key: string,
  ): PageMenuItem => ({
    label,
    action: { type: 'edit', command },
    enabled,
    accelerator: `CmdOrCtrl+${key}`,
  });
  return [
    edit('Cut', 'cut', editFlags.canCut, 'X'),
    edit('Copy', 'copy', editFlags.canCopy, 'C'),
    edit('Paste', 'paste', editFlags.canPaste, 'V'),
    edit('Select all', 'selectAll', editFlags.canSelectAll, 'A'),
  ];
}

function pageItems(params: MenuParams, tab: MenuTab): PageMenuItem[] {
  const items: PageMenuItem[] = [
    {
      label: 'Back',
      action: { type: 'go', step: 'back' },
      enabled: tab.canGoBack,
    },
    {
      label: 'Forward',
      action: { type: 'go', step: 'forward' },
      enabled: tab.canGoForward,
    },
    { label: 'Reload', action: { type: 'go', step: 'reload' } },
  ];
  if (!tab.byAgent) {
    items.push({ label: 'Save as PDF', action: { type: 'save-pdf' } });
  }
  items.push({
    label: 'Print…',
    action: { type: 'print' },
    accelerator: 'CmdOrCtrl+P',
  });
  const page = webUrl(params.pageURL);
  if (page) {
    items.push({
      label: 'View page source',
      action: {
        type: 'open-tab',
        url: `view-source:${page}`,
        background: false,
      },
    });
  }
  return items;
}

/** The menu as Electron builds it, each item running its action on click. */
export function menuTemplate(
  entries: PageMenuEntry[],
  run: (action: PageMenuAction) => void,
): MenuItemConstructorOptions[] {
  return entries.map((entry) =>
    entry === 'separator'
      ? { type: 'separator' }
      : {
          // A single & underlines the next letter on Windows and Linux.
          label: entry.label.replaceAll('&', '&&'),
          enabled: entry.enabled ?? true,
          ...(entry.accelerator
            ? { accelerator: entry.accelerator, registerAccelerator: false }
            : {}),
          click: () => run(entry.action),
        },
  );
}
