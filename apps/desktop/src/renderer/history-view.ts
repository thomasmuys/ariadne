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
import { createViewHead } from './view-head.ts';

/** The page the history is for, as the renderer has it open. */
export interface HistoryPage {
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
  /** Lists the open page's versions in place of the page. */
  show(): Promise<void>;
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
  const el = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    props: Partial<HTMLElementTagNameMap[K]> = {},
    ...children: (Node | string)[]
  ): HTMLElementTagNameMap[K] => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  };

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
  const modes = el(
    'div',
    { className: 'history-modes' },
    previewTab,
    compareTab,
  );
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
  let mode: Mode = 'preview';
  let unmount: (() => void) | undefined;
  /** Bumped by every list load, so a slower earlier list gives way. */
  let listSequence = 0;
  /** Bumped by every choice, so a slower earlier version gives way. */
  let chooseSequence = 0;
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
    const lines = diffLines(
      blockLines(selectedDoc, pageTitle),
      blockLines(page.doc, pageTitle),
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
    const mine = ++chooseSequence;
    forget();
    selected = version;
    renderList();
    body.append(
      el('p', { className: 'history-empty', textContent: 'Loading…' }),
    );
    let state: string;
    try {
      ({ state } = await api.call('pages.version', {
        id,
        versionId: version.id,
      }));
    } catch (error) {
      if (mine === chooseSequence) clearBody();
      onError(error);
      return;
    }
    if (mine !== chooseSequence || pageId !== id || !visible()) return;
    const doc = new Y.Doc();
    Y.applyUpdate(doc, fromBase64(state));
    selectedDoc = doc;
    renderBody();
  }

  async function load(): Promise<void> {
    const id = pageId;
    if (!id) return;
    const mine = ++listSequence;
    const listed = await api.call('pages.history', { id });
    if (mine !== listSequence || pageId !== id) return;
    versions = listed;
    loaded = true;
    const keep = versions.find((v) => v.id === selected?.id);
    if (keep) {
      selected = keep;
      renderList();
      // Its version may still be loading; `choose` shows it when it comes.
      // Still showing that version; a comparison may be out of date.
      if (mode === 'compare' && selectedDoc) renderBody();
      return;
    }
    forget();
    renderList();
    if (versions[0]) await choose(versions[0]);
  }

  const visible = () => !root.hidden;

  function hide(): void {
    if (!visible()) return;
    // Focus would fall to the page body; the caller puts it back.
    const hadFocus = root.contains(document.activeElement);
    root.hidden = true;
    listSequence++;
    chooseSequence++;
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
      if (pageId === id) hide();
      onNotice(
        `Restored the version from ${versionTime(version.createdAt)}. Ctrl+Z takes it back.`,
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
  });

  renderModes();

  return {
    async show() {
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
      await load();
    },
    hide,
    get visible() {
      return visible();
    },
  };
}
