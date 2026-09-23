import { useEffect, useRef, useState } from 'react';
import type { NoteCommandInput, NoteListEntry } from '../../contracts/index.ts';
import { itemHref } from '../routes.ts';

const emptyNote = {
  formatVersion: 1 as const,
  document: { type: 'doc', content: [{ type: 'paragraph', content: [] }] },
};

export function NoteList() {
  const bridge = window.ariadne;
  const [notes, setNotes] = useState<readonly NoteListEntry[]>([]);
  const [status, setStatus] = useState('Loading notes…');
  const [creating, setCreating] = useState(false);
  const retry = useRef<NoteCommandInput | null>(null);
  useEffect(() => {
    if (!bridge) return;
    let active = true;
    const load = () =>
      void bridge.listNotes().then(
        (result) => {
          if (active) {
            setNotes(result);
            setStatus('');
          }
        },
        () => {
          if (active) setStatus('Could not load notes. Retry.');
        },
      );
    load();
    const unsubscribe = bridge.onNoteChange(load);
    window.addEventListener('focus', load);
    return () => {
      active = false;
      unsubscribe();
      window.removeEventListener('focus', load);
    };
  }, [bridge]);
  if (!bridge) return null;
  const createNote = async () => {
    setCreating(true);
    setStatus('Creating note…');
    try {
      const command: NoteCommandInput = retry.current ?? {
        kind: 'create',
        expectedRevision: 0,
        idempotencyKey: crypto.randomUUID(),
        title: 'Untitled note',
        editor: emptyNote,
      };
      retry.current = command;
      const result = await bridge.executeNote(command);
      if (result.status === 'saved' || result.status === 'replayed') {
        retry.current = null;
        window.location.hash = itemHref(result.note.itemId);
      } else {
        if (result.status !== 'retryable') retry.current = null;
        setStatus(
          result.status === 'conflict'
            ? 'Note creation conflicted.'
            : result.reason,
        );
      }
    } catch {
      setStatus('Could not create the note. Retry.');
    } finally {
      setCreating(false);
    }
  };
  return (
    <section aria-labelledby="notes-heading">
      <h2 id="notes-heading">Your notes</h2>
      <button
        type="button"
        disabled={creating}
        onClick={() => {
          void createNote();
        }}
      >
        {retry.current ? 'Retry creating note' : 'New note'}
      </button>
      {status && <p role="status">{status}</p>}
      {notes.length === 0 && !status && (
        <p>No notes yet. Create one to begin writing.</p>
      )}
      <ul>
        {notes.map((entry) =>
          entry.status === 'ready' ? (
            <li key={entry.note.itemId}>
              <a href={itemHref(entry.note.itemId)}>{entry.note.title}</a>
              <span> · revision {entry.note.revision}</span>
            </li>
          ) : (
            <li key={entry.itemId}>
              {entry.title} · Cannot open: {entry.reason}
            </li>
          ),
        )}
      </ul>
    </section>
  );
}
