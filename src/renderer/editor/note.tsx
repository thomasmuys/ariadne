import { useCallback, useEffect, useRef, useState } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import type { JSONContent } from '@tiptap/core';
import type {
  EditorDocument,
  NoteCommandInput,
  NoteView,
} from '../../contracts/index.ts';
import { PageHeading } from '../boundaries.tsx';
import { editorExtensions } from './schema.ts';

interface Draft {
  base: NoteView;
  title: string;
  editor: EditorDocument;
}
const drafts = new Map<string, Draft>();
const copies = new Map<string, readonly Draft[]>();
const pendingRequests = new Map<string, NoteCommandInput>();
const activeEditors = new Map<string, Set<() => void>>();

export function NoteUnloadGuard() {
  useEffect(() => {
    const guard = (event: BeforeUnloadEvent) => {
      if (
        drafts.size > 0 ||
        pendingRequests.size > 0 ||
        [...copies.values()].some((value) => value.length > 0)
      )
        event.preventDefault();
    };
    window.addEventListener('beforeunload', guard);
    return () => {
      window.removeEventListener('beforeunload', guard);
    };
  }, []);
  return null;
}

function Surface({
  initial,
  onDraft,
  onEditor,
}: {
  readonly initial: EditorDocument;
  readonly onDraft: (editor: EditorDocument) => void;
  readonly onEditor: (editor: ReturnType<typeof useEditor>) => void;
}) {
  const editor = useEditor({
    extensions: editorExtensions(),
    content: structuredClone(initial.document) as unknown as JSONContent,
    shouldRerenderOnTransaction: false,
    editorProps: {
      attributes: {
        class: 'writing note-editor',
        role: 'textbox',
        'aria-label': 'Note editor',
        'aria-multiline': 'true',
        'aria-describedby': 'note-editor-help',
      },
    },
    onUpdate: ({ editor: current }) => {
      onDraft({
        formatVersion: 1,
        document: current.getJSON() as unknown as EditorDocument['document'],
      });
    },
  });
  useEffect(() => {
    onEditor(editor);
  }, [editor, onEditor]);
  return <EditorContent editor={editor} />;
}

export function NoteEditor({ itemId }: { readonly itemId: string }) {
  const bridge = window.ariadne;
  const [loaded, setLoaded] = useState<NoteView | null>(null);
  const [title, setTitle] = useState('');
  const [document, setDocument] = useState<EditorDocument | null>(null);
  const [generation, setGeneration] = useState(0);
  const [status, setStatus] = useState('Loading note…');
  const [loadFailure, setLoadFailure] = useState<
    'unavailable' | 'error' | null
  >(null);
  const [pending, setPending] = useState<NoteView | null>(null);
  const [localCopies, setLocalCopies] = useState<readonly Draft[]>([]);
  const [retry, setRetry] = useState<NoteCommandInput | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const accepted = useRef<NoteView | null>(null);
  const liveDraft = useRef<Draft | null>(null);
  const editor = useRef<ReturnType<typeof useEditor>>(null);
  const titleInput = useRef<HTMLInputElement>(null);
  const focusedInitially = useRef(false);
  const focusTitleAfterReplacement = useRef(false);
  useEffect(() => {
    if (
      loaded &&
      (!focusedInitially.current || focusTitleAfterReplacement.current)
    ) {
      focusedInitially.current = true;
      focusTitleAfterReplacement.current = false;
      titleInput.current?.focus();
    }
  }, [loaded, generation]);
  const readCurrent = useCallback(async () => {
    if (!bridge) return;
    const result = await bridge.readNote(itemId);
    if (result.status !== 'ready') {
      setLoadFailure(result.status === 'retryable' ? 'error' : 'unavailable');
      setStatus(
        result.status === 'missing'
          ? 'This note was not found.'
          : result.reason,
      );
      return;
    }
    setLoadFailure(null);
    const cached = drafts.get(itemId);
    setRetry(pendingRequests.get(itemId) ?? null);
    setLocalCopies(copies.get(itemId) ?? []);
    liveDraft.current = cached ?? {
      base: result.note,
      title: result.note.title,
      editor: result.note.editor,
    };
    accepted.current = cached?.base ?? result.note;
    setLoaded(cached?.base ?? result.note);
    setTitle(cached?.title ?? result.note.title);
    setDocument(cached?.editor ?? result.note.editor);
    setPending(
      cached && result.note.revision > cached.base.revision
        ? result.note
        : null,
    );
    setStatus(
      cached
        ? 'Local draft restored · based on revision ' +
            String(cached.base.revision)
        : 'Saved · revision ' + String(result.note.revision),
    );
  }, [bridge, itemId]);
  const refresh = useCallback(() => {
    void readCurrent().catch(() => {
      setLoadFailure('error');
      setStatus('Could not open this note. Retry.');
    });
  }, [readCurrent]);
  useEffect(() => {
    let readers = activeEditors.get(itemId);
    if (!readers) {
      readers = new Set();
      activeEditors.set(itemId, readers);
    }
    readers.add(refresh);
    refresh();
    return () => {
      readers.delete(refresh);
      if (readers.size === 0) activeEditors.delete(itemId);
    };
  }, [itemId, refresh]);
  const dirty =
    loaded !== null &&
    document !== null &&
    (title !== loaded.title ||
      JSON.stringify(document) !== JSON.stringify(loaded.editor));
  const incoming = useCallback(
    async (revision?: number) => {
      if (
        !bridge ||
        !loaded ||
        (revision !== undefined && revision <= loaded.revision)
      )
        return;
      const result = await bridge.readNote(itemId);
      if (result.status !== 'ready')
        throw new Error('Could not check for newer revisions.');
      if (
        result.note.revision > (accepted.current?.revision ?? loaded.revision)
      )
        setPending(result.note);
    },
    [bridge, itemId, loaded],
  );
  const checkForUpdates = useCallback(
    async (revision?: number) => {
      try {
        await incoming(revision);
        setUpdateError(null);
      } catch {
        setUpdateError('Could not check for newer revisions. Retry.');
      }
    },
    [incoming],
  );
  useEffect(() => {
    if (!bridge) return;
    const unsubscribe = bridge.onNoteChange((change) => {
      if (change.itemId === itemId) void checkForUpdates(change.revision);
    });
    const onFocus = () => {
      void checkForUpdates();
    };
    window.addEventListener('focus', onFocus);
    onFocus();
    return () => {
      unsubscribe();
      window.removeEventListener('focus', onFocus);
    };
  }, [bridge, itemId, checkForUpdates]);
  const save = useCallback(
    async (existing?: NoteCommandInput) => {
      if (!bridge || !loaded || !document || savingRef.current) return;
      savingRef.current = true;
      setSaving(true);
      const activeRetry =
        existing && pendingRequests.get(itemId) === existing
          ? existing
          : undefined;
      const command: NoteCommandInput = activeRetry ?? {
        kind: 'save',
        itemId,
        expectedRevision:
          drafts.get(itemId)?.base.revision ??
          liveDraft.current?.base.revision ??
          loaded.revision,
        idempotencyKey: crypto.randomUUID(),
        title,
        editor: document,
      };
      setRetry(command);
      pendingRequests.set(itemId, command);
      setStatus('Saving…');
      try {
        const result = await bridge.executeNote(command);
        if (result.status === 'saved' || result.status === 'replayed') {
          accepted.current = result.note;
          setLoaded(result.note);
          setRetry(null);
          if (pendingRequests.get(itemId) === command)
            pendingRequests.delete(itemId);
          setPending((value) =>
            value && value.revision > result.note.revision ? value : null,
          );
          setStatus('Saved · revision ' + String(result.note.revision));
          const current = drafts.get(itemId);
          if (current?.base.revision === command.expectedRevision) {
            const retained = { ...current, base: result.note };
            if (
              current.title === command.title &&
              JSON.stringify(current.editor) === JSON.stringify(command.editor)
            )
              drafts.delete(itemId);
            else drafts.set(itemId, retained);
            if (liveDraft.current === current) liveDraft.current = retained;
          }
          if (liveDraft.current?.base.revision === command.expectedRevision)
            liveDraft.current = { ...liveDraft.current, base: result.note };
        } else if (result.status === 'conflict') {
          setPending(result.current);
          setRetry(null);
          if (pendingRequests.get(itemId) === command)
            pendingRequests.delete(itemId);
          setStatus('A newer revision was saved. Your draft is still here.');
        } else {
          if (result.status !== 'retryable') {
            setRetry(null);
            if (pendingRequests.get(itemId) === command)
              pendingRequests.delete(itemId);
          }
          setStatus(result.reason);
        }
        if (result.status !== 'retryable')
          for (const reader of activeEditors.get(itemId) ?? [])
            if (reader !== refresh) reader();
      } catch {
        setStatus('Save status is uncertain. Retry with the same request.');
      } finally {
        savingRef.current = false;
        setSaving(false);
      }
    },
    [bridge, loaded, document, itemId, title, refresh],
  );
  useEffect(() => {
    const keyboard = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        void save(retry ?? undefined);
      }
    };
    window.addEventListener('keydown', keyboard);
    return () => {
      window.removeEventListener('keydown', keyboard);
    };
  }, [save, retry]);
  if (!bridge) return <p>Notes require the desktop app.</p>;
  if (!loaded || !document)
    return (
      <article>
        <PageHeading key={loadFailure ?? 'loading'}>
          {loadFailure === 'unavailable'
            ? 'Note unavailable'
            : loadFailure === 'error'
              ? 'Could not open note'
              : 'Note'}
        </PageHeading>
        <p role={loadFailure ? 'alert' : 'status'}>{status}</p>
        {loadFailure === 'error' && (
          <button
            type="button"
            onClick={() => {
              setLoadFailure(null);
              setStatus('Loading note…');
              refresh();
            }}
          >
            Retry opening
          </button>
        )}
        {loadFailure && (
          <p>
            <a href="#/">Return to Workspace</a>
          </p>
        )}
      </article>
    );
  return (
    <article>
      <p className="eyebrow">Personal note</p>
      <PageHeading>Note</PageHeading>
      <div className="note-title-field">
        <label htmlFor="note-title">Title</label>
        <input
          id="note-title"
          ref={titleInput}
          value={title}
          onChange={(event) => {
            const value = event.target.value;
            setTitle(value);
            const updated = {
              base: liveDraft.current?.base ?? loaded,
              title: value,
              editor: document,
            };
            liveDraft.current = updated;
            drafts.set(itemId, updated);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
              event.preventDefault();
              editor.current?.commands.focus('start');
            }
          }}
        />
      </div>
      <Surface
        key={generation}
        initial={document}
        onEditor={(value) => {
          editor.current = value;
        }}
        onDraft={(value) => {
          setDocument(value);
          const updated = {
            base: liveDraft.current?.base ?? loaded,
            title: liveDraft.current?.title ?? title,
            editor: value,
          };
          liveDraft.current = updated;
          drafts.set(itemId, updated);
        }}
      />
      <p id="note-editor-help">
        Enter from the title moves into the editor. Ctrl+S saves this note.
        Ctrl+Z and Ctrl+Shift+Z undo and redo editor changes.
      </p>
      <p role="status">
        {dirty ? 'Unsaved changes · ' : ''}
        {status}
      </p>
      {updateError && (
        <p role="alert">
          {updateError}{' '}
          <button type="button" onClick={() => void checkForUpdates()}>
            Retry checking updates
          </button>
        </p>
      )}
      <div className="editor-controls">
        <button
          type="button"
          disabled={saving}
          onClick={() => void save(retry ?? undefined)}
        >
          {saving ? 'Saving…' : retry ? 'Retry save' : 'Save note'}
        </button>
        <button
          type="button"
          className="button-secondary"
          onClick={() => editor.current?.chain().focus().undo().run()}
        >
          Undo
        </button>
        <button
          type="button"
          className="button-secondary"
          onClick={() => editor.current?.chain().focus().redo().run()}
        >
          Redo
        </button>
      </div>
      {pending && (
        <section aria-label="Newer note revision">
          <h2>Newer revision available</h2>
          <p>
            Revision {pending.revision} is available. Your unsaved draft stays
            in this session until you choose to open it.
          </p>
          <button
            type="button"
            disabled={saving || retry !== null}
            onClick={() => {
              if (dirty) {
                const retained = [
                  ...localCopies,
                  { base: loaded, title, editor: document },
                ];
                copies.set(itemId, retained);
                setLocalCopies(retained);
              }
              liveDraft.current = {
                base: pending,
                title: pending.title,
                editor: pending.editor,
              };
              accepted.current = pending;
              setLoaded(pending);
              setTitle(pending.title);
              setDocument(pending.editor);
              drafts.delete(itemId);
              setPending(null);
              setRetry(null);
              focusTitleAfterReplacement.current = true;
              setGeneration((value) => value + 1);
              setStatus('Opened revision ' + String(pending.revision));
            }}
          >
            Open newer revision
          </button>
        </section>
      )}
      {localCopies.length > 0 && (
        <section aria-label="Previous local draft">
          <h2>Previous local drafts</h2>
          {localCopies.map((copy, index) => (
            <button
              key={index}
              type="button"
              onClick={() => {
                setTitle(copy.title);
                setDocument(copy.editor);
                setLoaded(copy.base);
                accepted.current = copy.base;
                setPending(loaded);
                liveDraft.current = copy;
                drafts.set(itemId, copy);
                const remaining = localCopies.filter(
                  (_, position) => position !== index,
                );
                copies.set(itemId, remaining);
                setLocalCopies(remaining);
                focusTitleAfterReplacement.current = true;
                setGeneration((value) => value + 1);
              }}
            >
              {index === 0
                ? 'Restore local draft'
                : `Restore local draft ${String(index + 1)}`}
            </button>
          ))}
        </section>
      )}
      <p>
        <a href="#/">Return to Workspace</a>
      </p>
    </article>
  );
}
