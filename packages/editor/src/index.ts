import { PAGE_CONTENT_FIELD } from '@ariadne/contracts';
import { Editor } from '@tiptap/core';
import Collaboration from '@tiptap/extension-collaboration';
import StarterKit from '@tiptap/starter-kit';
import type * as Y from 'yjs';

/** Name of the Yjs fragment that holds a page's Tiptap content. */
export const PAGE_FRAGMENT = PAGE_CONTENT_FIELD;

export interface PageEditorOptions {
  /** Element the editor renders into. */
  element: HTMLElement;
  /** The page's Yjs document; the editor reads and writes `PAGE_FRAGMENT`. */
  doc: Y.Doc;
  placeholder?: string;
}

/**
 * Creates a Tiptap editor bound to a page's Yjs document. Every edit becomes a
 * Yjs update on `doc`, which the caller sends to the host.
 */
export function createPageEditor({ element, doc }: PageEditorOptions): Editor {
  return new Editor({
    element,
    // Styles live in the app's stylesheet so its CSP can forbid inline styles.
    injectCSS: false,
    extensions: [
      // Yjs keeps its own history, so the starter kit's undo stack is off.
      StarterKit.configure({ undoRedo: false }),
      Collaboration.configure({ document: doc, field: PAGE_FRAGMENT }),
    ],
    editorProps: { attributes: { class: 'page-editor', spellcheck: 'true' } },
  });
}

export { fromBase64, toBase64, UpdateBatcher } from './sync.ts';
export type { Editor } from '@tiptap/core';
