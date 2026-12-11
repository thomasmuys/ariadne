import {
  AI_EDIT_ORIGIN,
  applyAiUpdate,
  fromBase64,
  refreshEditorLabel,
  toBase64,
  UpdateBatcher,
  type Editor,
} from '@ariadne/editor';
import * as Y from 'yjs';
import { openingView } from './diagnostics/slow-window.ts';
import {
  $,
  FROM_HOST,
  LAST_PAGE_KEY,
  type Session,
  type Shell,
} from './shell.ts';
import { keepOnOneLine, showSaveState, type SaveState } from './view-head.ts';

export interface PageSessionsOptions {
  /** Makes the editor for an opened page's document. */
  mountEditor(doc: Y.Doc): Editor;
  /** Called once page `id` shows. */
  onOpened(id: string): void;
  /** Called before the open page closes, while it is still `current`. */
  beforeClose(): void;
  /** Called once the open page closed and its editor is gone. */
  afterClose(): void;
  /** After a reconnect, merges in what changed on the host while away. */
  catchUp(): Promise<void>;
  /** Called while the open page's title is typed. */
  onTitleTyped(): void;
  /** Called once the host stored a page's new title. */
  onTitleStored(): void;
}

export interface PageSessions {
  openPage(id: string): Promise<void>;
  closePage(keepEdits?: boolean): Promise<void>;
  dropSession(session: Session): void;
  saveNow(): Promise<boolean>;
  /** Applies a change to a page this window holds, made elsewhere. */
  applyUpdate(data: {
    id: string;
    update: string;
    by?: string | undefined;
  }): void;
}

/**
 * The open page and pages closed with edits not stored yet: loading, the
 * editor's document, autosave with retries, and the title field.
 */
export function createPageSessions(
  shell: Shell,
  {
    mountEditor,
    onOpened,
    beforeClose,
    afterClose,
    catchUp,
    onTitleTyped,
    onTitleStored,
  }: PageSessionsOptions,
): PageSessions {
  const { api } = shell;
  const pageView = $('#page');
  const titleInput = $<HTMLTextAreaElement>('#page-title');
  const editorElement = $('#editor');
  const saveState = $('#save-state');
  let renameTimer: ReturnType<typeof setTimeout> | undefined;
  /** The page being loaded, and changes to it from elsewhere that arrived meanwhile. */
  let loading: { id: string; updates: Uint8Array[] } | undefined;

  /** Tells the host which pages this window holds, so it sends their changes. */
  function updateWatch(): void {
    const ids = new Set<string>();
    if (loading) ids.add(loading.id);
    if (shell.current) ids.add(shell.current.id);
    for (const session of shell.unsaved) ids.add(session.id);
    api.watchPages([...ids]);
  }

  async function openPage(id: string): Promise<void> {
    if (shell.current?.id === id) return;
    shell.opening += 1;
    const opened = openingView('a page', 'page');
    try {
      await openPageNow(id);
    } finally {
      opened.done();
      shell.opening -= 1;
    }
  }

  async function openPageNow(id: string): Promise<void> {
    const asked = shell.opens.ask();
    await closePage();
    // Edits the host hasn't taken yet stay in memory: reopen that copy.
    const kept = [...shell.unsaved].find((s) => s.id === id);
    let doc: Y.Doc;
    let batcher: UpdateBatcher;
    if (kept) {
      if (asked.stale() || shell.current) return;
      shell.unsaved.delete(kept);
      ({ doc, batcher } = kept);
    } else {
      const waiting = { id, updates: [] as Uint8Array[] };
      loading = waiting;
      // Watch before loading, so no change falls between the two.
      updateWatch();
      let state: string;
      try {
        ({ state } = await api.call('pages.load', { id }));
      } finally {
        if (loading === waiting) loading = undefined;
      }
      // Another open started while this one waited: let it win.
      if (asked.stale() || shell.current) {
        updateWatch();
        return;
      }
      ({ doc, batcher } = createSession(id, state));
      for (const update of waiting.updates) {
        Y.applyUpdate(doc, update, FROM_HOST);
      }
    }
    const editor = mountEditor(doc);
    shell.current = { id, doc, editor, batcher };
    onOpened(id);

    const page = shell.pages.find((p) => p.id === id);
    titleInput.value = page?.title ?? '';
    // The editor is named after the title, which was only set now.
    refreshEditorLabel(editor);
    pageView.hidden = false;
    localStorage.setItem(LAST_PAGE_KEY, id);
    showSave(batcher.dirty ? 'pending' : 'saved');
    shell.renderTree();
    shell.renderDaily();
    updateWatch();
    shell.run(shell.loadBacklinks());
    // A kept copy may have missed changes made elsewhere while it was closed.
    if (kept && shell.connected) shell.run(catchUp());
  }

  /** Builds a page's document from host state, with autosave wired up. */
  function createSession(
    id: string,
    state: string,
  ): { doc: Y.Doc; batcher: UpdateBatcher } {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, fromBase64(state), FROM_HOST);
    const batcher: UpdateBatcher = new UpdateBatcher(
      doc,
      async (update, by) => {
        if (shell.current?.batcher === batcher) showSave('saving');
        await api.call('pages.update', {
          id,
          update: toBase64(update),
          ...(by ? { by } : {}),
        });
      },
      {
        remoteOrigin: FROM_HOST,
        remoteOrigins: [AI_EDIT_ORIGIN],
        onIdle: () => {
          if (
            shell.current?.batcher === batcher &&
            !shell.pendingRenames.has(id)
          ) {
            showSave('saved');
          }
        },
        onError: () => {
          if (shell.current?.batcher === batcher) showSave('failed');
          scheduleRetry();
        },
      },
    );
    doc.on('update', (_u: Uint8Array, origin: unknown) => {
      if (
        origin !== FROM_HOST &&
        origin !== AI_EDIT_ORIGIN &&
        shell.current?.batcher === batcher
      ) {
        showSave('pending');
      }
    });
    return { doc, batcher };
  }

  let retryTimer: ReturnType<typeof setTimeout> | undefined;

  /** Tries a failed save again after a pause, while the host stays connected. */
  function scheduleRetry(): void {
    clearTimeout(retryTimer);
    retryTimer = setTimeout(() => {
      // Offline, reconnecting runs the save instead.
      if (!shell.connected) return;
      void saveNow().then((ok) => {
        if (!ok) scheduleRetry();
      });
    }, 5000);
  }

  /**
   * Closes the open page. Its edits are saved first; if the host can't take
   * them now, the document stays in memory and is saved on the next attempt.
   */
  async function closePage(keepEdits = true): Promise<void> {
    const session = shell.current;
    if (!session) return;
    beforeClose();
    shell.current = undefined;
    session.editor.destroy();
    editorElement.replaceChildren();
    afterClose();
    pageView.hidden = true;
    if (!keepEdits) {
      dropSession(session);
      return;
    }
    shell.unsaved.add(session);
    updateWatch();
    await saveNow();
  }

  function dropSession(session: Session): void {
    shell.unsaved.delete(session);
    session.batcher.destroy();
    session.doc.destroy();
    updateWatch();
  }

  /** Sends pending text edits and renames now. Resolves false if any failed. */
  async function saveNow(): Promise<boolean> {
    const { pendingRenames, unsaved } = shell;
    clearTimeout(renameTimer);
    const renames = [...pendingRenames];
    const work: Promise<unknown>[] = renames.map(async ([id, title]) => {
      await api.call('pages.rename', { id, title });
      shell.renames.drop();
      onTitleStored();
      // Keep a newer title typed while this one was on its way.
      if (pendingRenames.get(id) === title) pendingRenames.delete(id);
    });
    if (shell.current) work.push(shell.current.batcher.flush());
    for (const session of unsaved) {
      work.push(
        session.batcher.flush().then(() => {
          // Skip a session that was reopened while this flush ran.
          if (unsaved.has(session) && !session.batcher.dirty) {
            dropSession(session);
          }
        }),
      );
    }
    const results = await Promise.allSettled(work);
    const ok = results.every((r) => r.status === 'fulfilled');
    const { current } = shell;
    if (!ok) {
      showSave('failed');
      scheduleRetry();
    } else if (
      current &&
      !current.batcher.dirty &&
      !pendingRenames.has(current.id)
    ) {
      showSave('saved');
    }
    return ok && unsaved.size === 0;
  }

  keepOnOneLine(titleInput);
  titleInput.addEventListener('input', () => {
    const { current } = shell;
    if (!current) return;
    const title = titleInput.value;
    const page = shell.pages.find((p) => p.id === current.id);
    if (page) page.title = title;
    shell.pendingRenames.set(current.id, title);
    showSave('pending');
    shell.renderTree();
    onTitleTyped();
    refreshEditorLabel(current.editor);
    clearTimeout(renameTimer);
    renameTimer = setTimeout(() => void saveNow(), 400);
  });
  titleInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      shell.current?.editor.commands.focus('start');
    }
  });

  function showSave(state: SaveState): void {
    showSaveState(saveState, state);
  }

  function applyUpdate(data: {
    id: string;
    update: string;
    by?: string | undefined;
  }) {
    const { id, update } = data;
    const { current } = shell;
    const bytes = fromBase64(update);
    const session =
      current?.id === id
        ? current
        : [...shell.unsaved].find((s) => s.id === id);
    if (session) {
      // The open editor can undo what the AI did; other changes stay out.
      if (data.by === 'ai' && current && session === current) {
        applyAiUpdate(current.editor, session.doc, bytes);
      } else {
        Y.applyUpdate(session.doc, bytes, FROM_HOST);
      }
    } else if (loading?.id === id) {
      loading.updates.push(bytes);
    }
  }

  return {
    openPage,
    closePage,
    dropSession,
    saveNow,
    applyUpdate,
  };
}
