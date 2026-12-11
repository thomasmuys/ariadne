import type { HostEvent } from '@ariadne/contracts';
import {
  AI_EDIT_ORIGIN,
  fromBase64,
  toBase64,
  UpdateBatcher,
} from '@ariadne/editor';
import * as Y from 'yjs';
import type { AriadneBridge } from '../../ipc.ts';
import type { SaveState } from '../view-head.ts';
import { latestAnswer } from '../latest-answer.ts';

/** Origin for updates that come from the host, so they are not sent back. */
const FROM_HOST = Symbol('host');

/** An editor showing a description. */
export interface MountedEditor {
  destroy(): void;
  focus(): void;
  /** Applies a change the AI made, as an undo step of its own. */
  applyAiUpdate(update: Uint8Array): void;
  /** Stops or allows typing, such as while a comment is on its way. */
  setEditable?(editable: boolean): void;
}

/** What else an editor may be for than a task's description. */
export interface EditorRole {
  /** Shows or writes a comment in the task's activity; read-only unless `editable`. */
  comment?: { editable: boolean };
}

/** Shows `doc` in an editor inside `element`, named `label` for screen readers. */
export type MountEditor = (
  element: HTMLElement,
  doc: Y.Doc,
  label: string,
  role?: EditorRole,
) => MountedEditor;

export interface TaskDescriptionsOptions {
  api: Pick<AriadneBridge, 'call' | 'onHostEvent'>;
  /** Shows task `id`'s description `doc` in an editor. */
  mountEditor(doc: Y.Doc, id: string): MountedEditor;
  /** Called when the open description's save state changes. */
  onSaveState(state: SaveState): void;
  onError(error: unknown): void;
  /** How long to wait before retrying a failed save. */
  retryMs?: number;
}

interface Session {
  id: string;
  doc: Y.Doc;
  batcher: UpdateBatcher;
  /** Set while the description shows. */
  editor?: MountedEditor | undefined;
}

export interface TaskDescriptions {
  /** Loads a task's description and shows it. Resolves once it shows. */
  open(id: string): Promise<void>;
  /** Saves and closes the open description. */
  close(): Promise<void>;
  /** The task whose description shows, if any. */
  readonly openId: string | undefined;
  focus(): void;
  /** Sends every pending edit now. Resolves false if any failed. */
  saveNow(): Promise<boolean>;
  /** After a reconnect, merges in what changed on the host while away. */
  catchUp(): Promise<void>;
  /** Drops a deleted task's description and any edits nobody can store. */
  forget(id: string): void;
}

/**
 * Edits task descriptions the way pages are edited: a Yjs document per task,
 * saved in batches with `tasks.update`, with changes from other windows and
 * clients merged in live. A description closed with edits the host has not
 * taken yet stays in memory until a later save gets them through.
 */
export function createTaskDescriptions({
  api,
  mountEditor,
  onSaveState,
  onError,
  retryMs = 5000,
}: TaskDescriptionsOptions): TaskDescriptions {
  let current: Session | undefined;
  /** Closed descriptions with edits the host has not confirmed yet. */
  const unsaved = new Set<Session>();
  /** The description being loaded, and changes to it that arrived meanwhile. */
  let loading: { id: string; updates: Uint8Array[] } | undefined;
  /** Increases with every open, so a slower earlier open gives way. */
  const loads = latestAnswer();
  let retryTimer: ReturnType<typeof setTimeout> | undefined;

  const show = (session: Session, state: SaveState) => {
    if (current === session) onSaveState(state);
  };

  api.onHostEvent((event: HostEvent) => {
    if (event.event !== 'task.updated') return;
    const { id, update, by } = event.data;
    const bytes = fromBase64(update);
    const session =
      current?.id === id ? current : [...unsaved].find((s) => s.id === id);
    if (session?.editor && by === 'ai') {
      session.editor.applyAiUpdate(bytes);
    } else if (session) {
      Y.applyUpdate(session.doc, bytes, FROM_HOST);
    } else if (loading?.id === id) {
      loading.updates.push(bytes);
    }
  });

  function createSession(id: string, state: string): Session {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, fromBase64(state), FROM_HOST);
    const session: Session = {
      id,
      doc,
      batcher: new UpdateBatcher(
        doc,
        async (update) => {
          show(session, 'saving');
          await api.call('tasks.update', { id, update: toBase64(update) });
        },
        {
          remoteOrigin: FROM_HOST,
          remoteOrigins: [AI_EDIT_ORIGIN],
          onIdle: () => show(session, 'saved'),
          onError: () => {
            show(session, 'failed');
            scheduleRetry();
          },
        },
      ),
    };
    doc.on('update', (_update: Uint8Array, origin: unknown) => {
      if (origin !== FROM_HOST && origin !== AI_EDIT_ORIGIN) {
        show(session, 'pending');
      }
    });
    return session;
  }

  function drop(session: Session): void {
    unsaved.delete(session);
    session.batcher.destroy();
    session.doc.destroy();
  }

  function scheduleRetry(): void {
    clearTimeout(retryTimer);
    retryTimer = setTimeout(() => {
      void saveNow().then((ok) => {
        if (!ok) scheduleRetry();
      });
    }, retryMs);
  }

  async function saveNow(): Promise<boolean> {
    const work: Promise<unknown>[] = [];
    if (current) work.push(current.batcher.flush());
    for (const session of unsaved) {
      work.push(
        session.batcher.flush().then(() => {
          // Skip a session that was reopened while this flush ran.
          if (unsaved.has(session) && !session.batcher.dirty) drop(session);
        }),
      );
    }
    const results = await Promise.allSettled(work);
    const ok = results.every((r) => r.status === 'fulfilled');
    if (!ok) {
      if (current) show(current, 'failed');
      scheduleRetry();
    }
    return ok && unsaved.size === 0;
  }

  async function close(): Promise<void> {
    // An open still loading gives way: the user already left it.
    loads.drop();
    loading = undefined;
    const session = current;
    if (!session) return;
    current = undefined;
    session.editor?.destroy();
    session.editor = undefined;
    unsaved.add(session);
    await saveNow();
  }

  async function catchUp(session: Session): Promise<void> {
    const { state } = await api.call('tasks.load', { id: session.id });
    // Yjs merges: anything already here is skipped.
    if (!session.doc.isDestroyed) {
      Y.applyUpdate(session.doc, fromBase64(state), FROM_HOST);
    }
  }

  async function open(id: string): Promise<void> {
    if (current?.id === id) return;
    const closing = close();
    const mine = loads.last();
    await closing;
    if (mine.stale()) return;
    const kept = [...unsaved].find((s) => s.id === id);
    let session: Session;
    if (kept) {
      unsaved.delete(kept);
      session = kept;
    } else {
      const waiting = { id, updates: [] as Uint8Array[] };
      loading = waiting;
      let state: string;
      try {
        ({ state } = await api.call('tasks.load', { id }));
      } finally {
        if (loading === waiting) loading = undefined;
      }
      // Another open started while this one waited: let it win.
      if (mine.stale() || current) return;
      session = createSession(id, state);
      for (const update of waiting.updates) {
        Y.applyUpdate(session.doc, update, FROM_HOST);
      }
    }
    session.editor = mountEditor(session.doc, id);
    current = session;
    onSaveState(session.batcher.dirty ? 'pending' : 'saved');
    // A kept copy may have missed changes made elsewhere while it was closed.
    if (kept) catchUp(session).catch(onError);
  }

  return {
    open,
    close,
    get openId() {
      return current?.id;
    },
    focus: () => current?.editor?.focus(),
    saveNow,
    catchUp: async () => {
      if (current) await catchUp(current);
    },
    forget(id) {
      if (current?.id === id) {
        const session = current;
        current = undefined;
        session.editor?.destroy();
        drop(session);
      }
      for (const session of unsaved) if (session.id === id) drop(session);
      if (loading?.id === id) {
        loading = undefined;
        loads.drop();
      }
    },
  };
}
