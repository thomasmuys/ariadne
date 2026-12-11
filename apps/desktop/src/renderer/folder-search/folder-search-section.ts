import {
  fileNameOf,
  type FolderSearchFolder,
  type FolderSearchSettings,
  type LeftOutFiles,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { el, keepingFocus } from '../dom.ts';
import { drawnState, holdRedraws } from '../hold-redraws.ts';
import { sizeText } from '../mail/attachments.ts';
import type { SettingsSection } from '../settings/settings-section.ts';
import { leftOutPart, type LeftOutActions } from './left-out-rules.ts';
import { latestAnswer } from '../latest-answer.ts';

/** How often the list asks again while a folder is being read. */
const READING_POLL_MS = 1000;

const count = (n: number) => n.toLocaleString('en');

/** Files left out of a folder's index, in words; empty when none are. */
export function leftOutText(leftOut: LeftOutFiles): string {
  const parts = [
    leftOut.tooLarge > 0 ? `${count(leftOut.tooLarge)} over 1 MB` : '',
    leftOut.binary > 0 ? `${count(leftOut.binary)} binary` : '',
    leftOut.notText > 0 ? `${count(leftOut.notText)} not UTF-8` : '',
  ].filter(Boolean);
  return parts.length > 0 ? `Left out: ${parts.join(', ')}.` : '';
}

/** How far a folder's index is, in words. */
export function indexText(folder: FolderSearchFolder): string {
  const { index, bytes } = folder;
  switch (index.state) {
    case 'off':
      return 'Not searched inside.';
    case 'failed':
      return `Could not be read: ${index.message}`;
    case 'reading':
      return index.total > 0
        ? `Reading files: ${count(index.read)} of ${count(index.total)}.`
        : 'Reading files…';
    case 'ready':
      return `${count(index.files)} ${index.files === 1 ? 'file' : 'files'} read, ${sizeText(bytes)} on disk.`;
  }
}

interface FolderSearchContext {
  api: Pick<AriadneBridge, 'call'>;
  connected(): boolean;
  onError(error: unknown): void;
}

export interface FolderSearchPart {
  readonly element: HTMLElement;
  /** Loads the folders, and keeps loading while one is being read. */
  show(): void;
  /** Stops loading and drops answers on their way. */
  hide(): void;
  setConnected(connected: boolean): void;
}

/** The folders with the switches the user changed and the host hasn't answered. */
export function withPending(
  folders: readonly FolderSearchFolder[],
  pending: ReadonlyMap<string, boolean>,
): FolderSearchFolder[] {
  return folders.map((folder) => {
    const on = pending.get(folder.folder);
    return on === undefined ? folder : { ...folder, on };
  });
}

/** Changes to what a folder leaves out, each answered with the whole section. */
function leftOutActions(
  api: FolderSearchContext['api'],
  folder: string,
  change: (send: () => Promise<FolderSearchSettings>) => void,
): Omit<LeftOutActions, 'live'> {
  return {
    setRule(rule, leftOut) {
      change(() =>
        api.call('projectFiles.setLeftOut', { folder, rule, leftOut }),
      );
    },
    setGeneratedSearch(within, searched) {
      change(() =>
        api.call('projectFiles.setGeneratedSearch', {
          folder,
          within,
          searched,
        }),
      );
    },
  };
}

/** The section's fixed parts: the switch for new folders and the list. */
function skeleton() {
  const newFolders = el('input', {
    type: 'checkbox',
    id: 'folder-search-new',
    disabled: true,
  });
  const list = el('ul', { className: 'folder-search-list' });
  const empty = el('p', {
    className: 'settings-intro',
    textContent:
      'No project links a folder yet. Link one in a project’s Files, or in Projects.',
    hidden: true,
  });
  const element = el(
    'div',
    { className: 'settings-fields' },
    el(
      'label',
      { className: 'setting-check' },
      newFolders,
      'Search inside new linked folders',
    ),
    el('h3', {
      className: 'settings-subhead',
      id: 'linked-folders',
      textContent: 'Linked folders',
    }),
    empty,
    list,
  );
  return { element, newFolders, list, empty };
}

/**
 * Settings › Data › Folder search: whether newly linked folders are read for
 * search inside files, and each linked folder with its own switch, how far
 * its index is and Read again.
 */
export function createFolderSearch(
  context: FolderSearchContext,
): FolderSearchPart {
  const { element, newFolders, list, empty } = skeleton();

  /** Every load and change asks anew, so an older answer never lands last. */
  const answers = latestAnswer();
  let shown = false;
  let last: FolderSearchSettings | undefined;
  /** Switches sent and not answered yet, drawn over any older answer. */
  const pending = new Map<string, boolean>();
  let poll: ReturnType<typeof setTimeout> | undefined;
  let drawn = drawnState();
  const held = holdRedraws(list, () => {
    if (last) draw(last);
  });

  function stopPolling(): void {
    clearTimeout(poll);
    poll = undefined;
  }

  function load(): void {
    stopPolling();
    const asked = answers.ask();
    if (!context.connected()) return;
    context.api.call('projectFiles.searchSettings', {}).then(
      (settings) => {
        if (!asked.stale()) apply(settings);
      },
      (error: unknown) => {
        if (!asked.stale()) context.onError(error);
      },
    );
  }

  /** Shows an answer, and asks again soon while a folder is being read. */
  function apply(settings: FolderSearchSettings): void {
    last = settings;
    draw(settings);
    stopPolling();
    const reading = settings.folders.some(
      (folder) => folder.index.state === 'reading',
    );
    if (shown && reading) poll = setTimeout(load, READING_POLL_MS);
  }

  /** Sends a change; its answer is the whole section as it is now. */
  function change(
    send: () => Promise<FolderSearchSettings>,
    settled?: () => void,
  ): void {
    stopPolling();
    const asked = answers.ask();
    send().then(
      (settings) => {
        settled?.();
        if (!asked.stale()) apply(settings);
      },
      (error: unknown) => {
        settled?.();
        context.onError(error);
        if (!asked.stale()) load();
      },
    );
  }

  newFolders.addEventListener('change', () => {
    const on = newFolders.checked;
    change(() => context.api.call('projectFiles.setSearchNewFolders', { on }));
  });

  function draw(settings: FolderSearchSettings): void {
    newFolders.checked = settings.newFolders;
    newFolders.disabled = !context.connected();
    const folders = withPending(settings.folders, pending);
    empty.hidden = folders.length > 0;
    if (held() || !drawn.changed({ folders, live: context.connected() }))
      return;
    keepingFocus(list, () => {
      list.replaceChildren(...folders.map(row));
    });
  }

  function row(folder: FolderSearchFolder): HTMLLIElement {
    const { api } = context;
    const { folder: path } = folder;
    return folderRow(folder, {
      live: context.connected(),
      ...leftOutActions(api, path, change),
      onSwitch(on) {
        pending.set(folder.folder, on);
        const sent = () => {
          if (pending.get(folder.folder) === on) pending.delete(folder.folder);
        };
        change(
          () => api.call('projectFiles.setFolderSearch', { folder: path, on }),
          sent,
        );
      },
      onReadAgain() {
        change(
          () => api.call('projectFiles.readAgain', { folder: folder.folder }),
          // The answer may look just like the last one: draw it anyway.
          () => (drawn = drawnState()),
        );
      },
    });
  }

  /** Drops answers on their way and stops asking. */
  function hide(): void {
    answers.drop();
    stopPolling();
  }

  return {
    element,
    show() {
      shown = true;
      load();
    },
    hide() {
      shown = false;
      hide();
    },
    setConnected(connected) {
      // Drawn again: every control follows the connection.
      drawn = drawnState();
      if (last) draw(last);
      if (connected && shown) load();
      else if (!connected) hide();
    },
  };
}

/**
 * One linked folder: its switch, where it is and who links it, how far its
 * index is, Read again while it is searched, and what it leaves out.
 */
function folderRow(
  folder: FolderSearchFolder,
  options: LeftOutActions & {
    onSwitch(on: boolean): void;
    onReadAgain(): void;
  },
): HTMLLIElement {
  const name = fileNameOf(folder.folder);
  const box = el('input', {
    type: 'checkbox',
    checked: folder.on,
    disabled: !options.live,
  });
  box.dataset.focusKey = `on:${folder.folder}`;
  box.addEventListener('change', () => {
    options.onSwitch(box.checked);
  });
  const state = el('p', {
    className: 'folder-search-state',
    textContent: indexText(folder),
  });
  state.dataset.state = folder.index.state;
  const item = el(
    'li',
    { className: 'folder-search-folder' },
    el('label', { className: 'setting-check folder-search-name' }, box, name),
    el('p', {
      className: 'folder-search-where',
      textContent: `${folder.folder} · ${folder.projects.join(', ')}`,
    }),
    state,
  );
  const leftOut =
    folder.index.state === 'ready' || folder.index.state === 'reading'
      ? leftOutText(folder.index.leftOut)
      : '';
  if (leftOut)
    item.append(
      el('p', { className: 'folder-search-left-out', textContent: leftOut }),
    );
  if (folder.on) {
    const again = el('button', {
      type: 'button',
      className: 'quiet small',
      disabled: !options.live,
    });
    again.dataset.focusKey = `again:${folder.folder}`;
    // While reading it stays, enabled, so it keeps the focus; it does nothing.
    const busy = (reading: boolean) => {
      again.setAttribute('aria-disabled', String(reading));
      again.textContent = reading ? 'Reading…' : 'Read again';
      again.setAttribute(
        'aria-label',
        reading ? `Reading ${name}` : `Read ${name} again`,
      );
    };
    busy(folder.index.state === 'reading');
    again.addEventListener('click', () => {
      if (again.getAttribute('aria-disabled') === 'true') return;
      busy(true);
      options.onReadAgain();
    });
    item.append(el('div', { className: 'settings-actions' }, again));
  }
  item.append(leftOutPart(folder, options));
  return item;
}

/** Settings › Data › Folder search. */
export const folderSearchSection: SettingsSection = {
  id: 'folder-search',
  label: 'Folder search',
  group: 'Data',
  description:
    'Ariadne reads the text files in your projects’ linked folders, so a project’s search finds words inside them. The index stays on this computer and is not backed up.',
  keywords: [
    'index',
    'files',
    'linked folders',
    'search inside',
    'disk',
    'left out',
    'leave out',
    'ignore',
    'generated',
  ],
  settings: [
    {
      label: 'Search inside new linked folders',
      help: 'Read the text of files in folders projects link.',
      keywords: ['index', 'files', 'code'],
      anchor: 'folder-search-new',
    },
    {
      label: 'Linked folders',
      help: 'Turn reading on or off for each linked folder.',
      keywords: ['index', 'exclude'],
      anchor: 'linked-folders',
    },
  ],
  mount(root, context) {
    const part = createFolderSearch(context);
    root.append(part.element);
    return part;
  },
};
