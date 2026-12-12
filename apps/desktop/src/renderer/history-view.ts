import type { PageVersion } from '@ariadne/contracts';
import { fromBase64 } from '@ariadne/editor';
import * as Y from 'yjs';
import type { AriadneBridge } from '../ipc.ts';
import {
  blockLines,
  diffLines,
  foldUnchanged,
  versionDetail,
  versionTime,
} from './history.ts';
import {
  changesValues,
  propertyLines,
  propertyList,
  type RowVersion,
} from './history-properties.ts';
import { createViewHead } from './view-head.ts';
import { el } from './dom.ts';
import { latestAnswer } from './latest-answer.ts';

const VERSION_GONE_TEXT =
  'That version is no longer kept: History keeps a page’s last 100 versions. Showing the newest.';

/** The page the history is for, as the renderer has it open. */
interface HistoryPage {
  id: string;
  title: string;
  /** The open page's document, with edits not saved yet. */
  doc: Y.Doc;
}

export interface HistoryViewOptions {
  root: HTMLElement;
  api: Pick<AriadneBridge, 'call' | 'onHostEvent'>;
  /** The page open in the editor, if any. */
  current(): HistoryPage | undefined;
  /**
   * Shows a version read-only inside `element`, named `label` for screen
   * readers. Returns a cleanup.
   */
  mountPreview(
    element: HTMLElement,
    doc: Y.Doc,
    label: () => string,
  ): () => void;
  /** A page's current title, for page links in a comparison. */
  pageTitle(id: string): string | undefined;
  /** Saves pending edits before a restore. Resolves false if that failed. */
  saveNow(): Promise<boolean>;
  /**
   * Applies a restore's update to the open page `id`, so the editor shows it
   * (and Ctrl+Z can take it back).
   */
  applyRestore(id: string, update: Uint8Array): void;
  /**
   * Called when the view closes, to show the page again. `hadFocus` says the
   * view held the focus, which should then go back to the page.
   */
  onClose(hadFocus: boolean): void;
  /** Tells the user something worked, such as a restore. */
  onNotice(text: string): void;
  onError(error: unknown): void;
}

export interface HistoryView {
  /**
   * Lists the open page's versions in place of the page, with `versionId`
   * chosen when given (what an agent was told), else the newest.
   */
  show(versionId?: number): Promise<void>;
  /** Hides the view; the page shows again. */
  hide(): void;
  readonly visible: boolean;
}

type Mode = 'preview' | 'compare';

/**
 * A page's history, shown in place of the page: its saved versions, newest
 * first, and the chosen one either as it was or compared with the page now,
 * with a button to restore it.
 */
export function createHistoryView({
  root,
  api,
  current,
  mountPreview,
  pageTitle,
  saveNow,
  applyRestore,
  onClose,
  onNotice,
  onError,
}: HistoryViewOptions): HistoryView {
  const back = el('button', {
    type: 'button',
    className: 'history-back quiet small',
    textContent: 'Back to page',
  });
  const head = createViewHead(back);
  const heading = head.title;
  heading.id = 'history-heading';
  const list = el('ul', { className: 'history-list' });
  list.setAttribute('aria-label', 'Versions');
  const previewTab = el('button', { type: 'button', textContent: 'Preview' });
  const compareTab = el('button', {
    type: 'button',
    textContent: 'Compare with now',
  });
  const modes = el('div', { className: 'segmented' }, previewTab, compareTab);
  modes.setAttribute('role', 'group');
  modes.setAttribute('aria-label', 'Show');
  const restore = el('button', {
    type: 'button',
    className: 'history-restore primary',
    textContent: 'Restore this version',
  });
  const toolbar = el('div', { className: 'history-toolbar' }, modes, restore);
  const body = el('div', { className: 'history-body' });
  body.setAttribute('aria-live', 'polite');
  const pane = el('div', { className: 'history-pane' }, toolbar, body);
  root.replaceChildren(
    head.element,
    el('div', { className: 'history-columns' }, list, pane),
  );
  root.setAttribute('aria-labelledby', 'history-heading');

  let pageId: string | undefined;
  let versions: PageVersion[] = [];
  let selected: PageVersion | undefined;
  let selectedDoc: Y.Doc | undefined;
  /** A row's values in the chosen version, and now; null for no row. */
  let selectedRow: RowVersion | null = null;
  let mode: Mode = 'preview';
  let unmount: (() => void) | undefined;
  /** Every list load asks anew, so a slower earlier list gives way. */
  const lists = latestAnswer();
  /** Every choice asks anew, so a slower earlier version gives way. */
  const choices = latestAnswer();
  /** The row's values again after they change, for a comparison. */
  const rowValues = latestAnswer();
  let restoring = false;
  /** False until the first list arrives, so "no versions" doesn't flash. */
  let loaded = false;

  const clearBody = () => {
    unmount?.();
    unmount = undefined;
    body.replaceChildren();
  };

  const forget = () => {
    clearBody();
    selectedDoc?.destroy();
    selectedDoc = undefined;
    selectedRow = null;
    selected = undefined;
  };

  function renderList(): void {
    const now = new Date();
    list.replaceChildren(
      ...versions.map((version) => {
        const button = el(
          'button',
          { type: 'button' },
          el('span', {
            className: 'history-time',
            textContent: versionTime(version.createdAt, now),
          }),
          el('span', {
            className: 'history-who',
            textContent: versionDetail(version, now),
          }),
        );
        if (version.id === selected?.id) {
          button.setAttribute('aria-current', 'true');
        }
        button.addEventListener('click', () => void choose(version));
        return el('li', {}, button);
      }),
    );
    const none = versions.length === 0;
    toolbar.hidden = none;
    if (none) {
      clearBody();
      body.append(
        el('p', {
          className: 'history-empty',
          textContent: !loaded
            ? 'Loading…'
            : 'No earlier versions yet. A version is saved after a minute without edits, and before the AI or an agent changes the page.',
        }),
      );
    }
  }

  function renderModes(): void {
    previewTab.setAttribute('aria-pressed', String(mode === 'preview'));
    compareTab.setAttribute('aria-pressed', String(mode === 'compare'));
  }

  function renderBody(): void {
    clearBody();
    const page = current();
    if (!selectedDoc || !page || page.id !== pageId) return;
    if (mode === 'preview') {
      const element = el('div', { className: 'history-preview' });
      const properties = propertyList(selectedRow);
      if (properties) body.append(properties);
      body.append(element);
      const version = selected;
      // Read when asked, so a rename meanwhile shows in the name.
      const label = () => {
        const title = current()?.title.trim() || 'Untitled';
        return version
          ? `${title} as of ${versionTime(version.createdAt, new Date())}`
          : `${title}, earlier version`;
      };
      unmount = mountPreview(element, selectedDoc, label);
      return;
    }
    // A row's properties compare first, as lines like its text's.
    const lines = diffLines(
      [
        ...propertyLines(selectedRow, 'values'),
        ...blockLines(selectedDoc, pageTitle),
      ],
      [
        ...propertyLines(selectedRow, 'now'),
        ...blockLines(page.doc, pageTitle),
      ],
    );
    if (lines.every((line) => line.kind === 'same')) {
      body.append(
        el('p', {
          className: 'history-empty',
          textContent: 'This version is the same as the page now.',
        }),
      );
      return;
    }
    const legend = el('p', {
      className: 'history-legend',
      textContent:
        'Struck-through lines are only in this version; highlighted lines were added since.',
    });
    const diff = el('ol', { className: 'history-diff' });
    for (const line of foldUnchanged(lines)) {
      if (line.kind === 'folded') {
        diff.append(
          el('li', {
            className: 'folded',
            textContent: `${line.count} unchanged ${line.count === 1 ? 'line' : 'lines'}`,
          }),
        );
        continue;
      }
      const item =
        line.kind === 'removed'
          ? el('del', { textContent: line.text })
          : line.kind === 'added'
            ? el('ins', { textContent: line.text })
            : line.text;
      const li = el('li', { className: line.kind }, item);
      if (line.kind !== 'same') {
        // Screen readers skip del and ins styling, so say it.
        li.prepend(
          el('span', {
            className: 'visually-hidden',
            textContent: line.kind === 'removed' ? 'Removed: ' : 'Added: ',
          }),
        );
      }
      diff.append(li);
    }
    body.append(legend, diff);
  }

  async function choose(version: PageVersion): Promise<void> {
    const id = pageId;
    if (!id) return;
    const mine = choices.ask();
    // A change to the row's values while this loads asks again.
    const values = rowValues.ask();
    forget();
    selected = version;
    renderList();
    body.append(
      el('p', { className: 'history-empty', textContent: 'Loading…' }),
    );
    let state: string;
    let row: RowVersion | null;
    try {
      [{ state }, row] = await Promise.all([
        api.call('pages.version', { id, versionId: version.id }),
        api.call('databases.rowVersion', { id, versionId: version.id }),
      ]);
    } catch (error) {
      if (!mine.stale()) clearBody();
      onError(error);
      return;
    }
    if (mine.stale() || pageId !== id || !visible()) return;
    const doc = new Y.Doc();
    Y.applyUpdate(doc, fromBase64(state));
    selectedDoc = doc;
    if (!values.stale()) selectedRow = row;
    renderBody();
  }

  /** Reads the row's values now again, when they changed meanwhile. */
  async function reloadValues(): Promise<void> {
    const id = pageId;
    const version = selected;
    if (!id || !version) return;
    const mine = rowValues.ask();
    const row = await api.call('databases.rowVersion', {
      id,
      versionId: version.id,
    });
    if (mine.stale() || pageId !== id || selected !== version) return;
    selectedRow = row;
    // While the version still loads, its choose() draws these values.
    if (mode === 'compare' && selectedDoc) renderBody();
  }

  /** Lists the versions, choosing `wanted` when given and still kept. */
  async function load(wanted?: number): Promise<void> {
    const id = pageId;
    if (!id) return;
    const mine = lists.ask();
    const listed = await api.call('pages.history', { id });
    if (mine.stale() || pageId !== id) return;
    versions = listed;
    loaded = true;
    const asked = versions.find((v) => v.id === wanted);
    if (wanted !== undefined && !asked) onNotice(VERSION_GONE_TEXT);
    const keep = versions.find((v) => v.id === selected?.id);
    if (keep && (!asked || asked === keep)) {
      selected = keep;
      renderList();
      // Its version may still be loading; `choose` shows it when it comes.
      // Still showing that version; a comparison may be out of date.
      if (mode === 'compare' && selectedDoc) renderBody();
      return;
    }
    forget();
    renderList();
    const first = asked ?? versions[0];
    if (first) await choose(first);
  }

  const visible = () => !root.hidden;

  function hide(): void {
    if (!visible()) return;
    // Focus would fall to the page body; the caller puts it back.
    const hadFocus = root.contains(document.activeElement);
    root.hidden = true;
    lists.drop();
    choices.drop();
    rowValues.drop();
    forget();
    versions = [];
    pageId = undefined;
    list.replaceChildren();
    onClose(hadFocus);
  }

  async function doRestore(): Promise<void> {
    const version = selected;
    const id = pageId;
    if (!version || !id || restoring) return;
    restoring = true;
    restore.disabled = true;
    try {
      // Edits typed just before must be on the host, or the restore
      // would land under them.
      if (!(await saveNow())) {
        throw new Error(
          'Your latest edits are not saved yet, so nothing was restored. Try again in a moment.',
        );
      }
      const { update } = await api.call('pages.restore', {
        id,
        versionId: version.id,
      });
      if (current()?.id === id) applyRestore(id, fromBase64(update));
      const withValues = changesValues(selectedRow);
      if (pageId === id) hide();
      const when = versionTime(version.createdAt);
      onNotice(
        withValues
          ? `Restored the version from ${when}, its properties too. Ctrl+Z takes back the text; History keeps the properties as they were.`
          : `Restored the version from ${when}. Ctrl+Z takes it back.`,
      );
    } finally {
      restoring = false;
      restore.disabled = false;
    }
  }

  previewTab.addEventListener('click', () => {
    mode = 'preview';
    renderModes();
    renderBody();
  });
  compareTab.addEventListener('click', () => {
    mode = 'compare';
    renderModes();
    renderBody();
  });
  restore.addEventListener('click', () => void doRestore().catch(onError));
  back.addEventListener('click', hide);
  root.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      hide();
    }
  });
  api.onHostEvent((event) => {
    if (
      event.event === 'page.versions' &&
      visible() &&
      event.data.id === pageId
    ) {
      void load().catch(onError);
    }
    if (
      event.event === 'databases.changed' &&
      visible() &&
      pageId !== undefined &&
      (event.data.rows === null || event.data.rows.includes(pageId))
    ) {
      void reloadValues().catch(onError);
    }
  });

  renderModes();

  return {
    async show(versionId) {
      const page = current();
      if (!page) return;
      pageId = page.id;
      heading.textContent = `History of “${page.title || 'Untitled'}”`;
      root.hidden = false;
      mode = 'preview';
      renderModes();
      forget();
      versions = [];
      loaded = false;
      renderList();
      back.focus();
      await load(versionId);
    },
    hide,
    get visible() {
      return visible();
    },
  };
}
