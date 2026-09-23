import { useEffect, useRef, useState } from 'react';
import { EditorContent, useEditor, useEditorState } from '@tiptap/react';
import type { Editor } from '@tiptap/core';
import { getSchema } from '@tiptap/core';
import { PageHeading } from '../boundaries.tsx';
import {
  documentJSON,
  editorExtensions,
  paragraph,
  sampleDocument,
} from './schema.ts';
import { ProofSession } from './session.ts';

export const editorProofId = 'editor-proof';

function Toolbar({ editor }: { readonly editor: Editor }) {
  const state = useEditorState({
    editor,
    selector: ({ editor: current }) => ({
      bold: current.isActive('bold'),
      italic: current.isActive('italic'),
      undo: current.can().undo(),
      redo: current.can().redo(),
      table: current.isActive('table'),
      heading: current.isActive('heading', { level: 2 }),
      bulletList: current.isActive('bulletList'),
    }),
  });
  return (
    <div className="editor-controls" role="group" aria-label="Text formatting">
      <button
        type="button"
        className="button-secondary"
        aria-pressed={state.bold}
        onClick={() => editor.chain().focus().toggleBold().run()}
      >
        Bold
      </button>
      <button
        type="button"
        className="button-secondary"
        aria-pressed={state.italic}
        onClick={() => editor.chain().focus().toggleItalic().run()}
      >
        Italic
      </button>
      <button
        type="button"
        className="button-secondary"
        aria-pressed={state.heading}
        onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
      >
        Heading 2
      </button>
      <button
        type="button"
        className="button-secondary"
        aria-pressed={state.bulletList}
        onClick={() => editor.chain().focus().toggleBulletList().run()}
      >
        Bullet list
      </button>
      <button
        type="button"
        className="button-secondary"
        disabled={state.table}
        onClick={() =>
          editor
            .chain()
            .focus()
            .insertTable({ rows: 3, cols: 2, withHeaderRow: true })
            .run()
        }
      >
        Insert table
      </button>
      <button
        type="button"
        className="button-secondary"
        disabled={!state.table}
        onClick={() => editor.chain().focus().addRowAfter().run()}
      >
        Add row
      </button>
      <button
        type="button"
        className="button-secondary"
        disabled={!state.undo}
        onClick={() => editor.chain().focus().undo().run()}
      >
        Undo
      </button>
      <button
        type="button"
        className="button-secondary"
        disabled={!state.redo}
        onClick={() => editor.chain().focus().redo().run()}
      >
        Redo
      </button>
    </div>
  );
}

function Surface({
  session,
  changed,
}: {
  readonly session: ProofSession;
  readonly changed: () => void;
}) {
  const [message, setMessage] = useState('');
  const editor = useEditor({
    extensions: editorExtensions(),
    content: documentJSON(session.local),
    shouldRerenderOnTransaction: false,
    editorProps: {
      attributes: {
        class: 'writing note-editor',
        role: 'textbox',
        'aria-label': 'Sample note editor',
        'aria-multiline': 'true',
        'aria-describedby': 'editor-help',
      },
    },
    onUpdate: ({ editor: current }) => {
      const wasDirty = session.dirty;
      session.update(current.state.doc);
      if (session.dirty !== wasDirty) changed();
    },
  });
  return (
    <>
      <Toolbar editor={editor} />
      <div
        onCompositionStartCapture={() => {
          session.composing = true;
        }}
        onCompositionEndCapture={() => {
          session.composing = false;
        }}
      >
        <EditorContent editor={editor} />
      </div>
      <p id="editor-help">
        Ctrl+B / Ctrl+I format a selection. Ctrl+Z / Ctrl+Shift+Z undo and redo
        this editor session. In a table, Tab moves between cells. These actions
        do not restore durable history.
      </p>
      <details className="editor-exercises">
        <summary>Try sample updates and a long note</summary>
        <p>
          Incoming sample revisions wait here until you open them. Your current
          selection and local edits stay in place.
        </p>
        <div className="editor-controls">
          <button
            type="button"
            className="button-secondary"
            onClick={() => {
              const revision =
                (session.pending?.revision ?? session.revision) + 1;
              session.receive({
                revision,
                document: editor.schema.nodeFromJSON({
                  type: 'doc',
                  content: [
                    paragraph(
                      `Incoming sample revision ${String(revision)}. This text arrived separately from your local draft.`,
                    ),
                  ],
                }),
              });
              changed();
            }}
          >
            Receive newer sample
          </button>
          <button
            type="button"
            className="button-secondary"
            onClick={() => {
              session.receive({
                revision: (session.pending?.revision ?? session.revision) + 1,
                document: editor.schema.nodeFromJSON(sampleDocument(true)),
              });
              changed();
            }}
          >
            Prepare 1,000-paragraph sample
          </button>
        </div>
      </details>
      {session.pending && (
        <section aria-label="Incoming sample revision">
          <h2>Newer sample available</h2>
          <p>
            Sample revision {session.pending.revision}. Opening it starts a new
            undo session. Any changed local draft is kept below as a recoverable
            copy for this session.
          </p>
          <details>
            <summary>Preview incoming text</summary>
            <pre className="editor-preview">
              {session.pending.document.textContent}
            </pre>
          </details>
          <button
            type="button"
            onClick={() => {
              if (!editor.view.composing && session.openIncoming()) changed();
              else
                setMessage(
                  'Finish the current text composition, then open the newer sample.',
                );
            }}
          >
            Open newer sample
          </button>
        </section>
      )}
      {message && <p role="status">{message}</p>}
      {session.copies.length > 0 && (
        <section aria-label="Recoverable local copies">
          <h2>Your local copies</h2>
          <p>
            Kept in memory while this app stays open. Opening a copy replaces
            the editor text and can be undone.
          </p>
          {session.copies.map((copy, index) => (
            <details key={index}>
              <summary>Local copy {index + 1}</summary>
              <pre className="editor-preview">{copy.textContent}</pre>
              <button
                type="button"
                className="button-secondary"
                onClick={() => {
                  if (session.composing || editor.view.composing) {
                    setMessage(
                      'Finish the current text composition before opening a copy.',
                    );
                    return;
                  }
                  editor.chain().focus().setContent(documentJSON(copy)).run();
                }}
              >
                Open local copy {index + 1}
              </button>
            </details>
          ))}
        </section>
      )}
    </>
  );
}

export function EditorProof({ active }: { readonly active: boolean }) {
  const [session] = useState(
    () =>
      new ProofSession(
        getSchema(editorExtensions()).nodeFromJSON(sampleDocument()),
      ),
  );
  const [, refresh] = useState(0);
  const changed = () => {
    refresh((value) => value + 1);
  };
  const article = useRef<HTMLElement>(null);
  useEffect(() => {
    const guard = (event: BeforeUnloadEvent) => {
      if (session.dirty || session.copies.length > 0 || session.composing)
        event.preventDefault();
    };
    window.addEventListener('beforeunload', guard);
    return () => {
      window.removeEventListener('beforeunload', guard);
    };
  }, [session]);
  useEffect(() => {
    if (active && session.generation > 0)
      article.current?.querySelector<HTMLElement>('[role="textbox"]')?.focus();
  }, [active, session.generation]);
  return (
    <article ref={article} hidden={!active}>
      <p className="eyebrow">Editor sample · Session only</p>
      {active && <PageHeading>A little room to write</PageHeading>}
      <p>
        Use sample text only. Nothing is saved to disk. Leaving this page keeps
        your draft; closing or reloading the app ends this session.
      </p>
      <p role="status">
        {session.dirty ? 'Local changes · not saved' : 'Unchanged sample'} ·
        sample revision {session.revision}
      </p>
      <Surface key={session.generation} session={session} changed={changed} />
      <p>
        <a href="#/">Return to Workspace</a>
      </p>
    </article>
  );
}
