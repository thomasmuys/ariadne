import { PAGE_CONTENT_FIELD } from '@ariadne/contracts';
import { Editor } from '@tiptap/core';
import type { Transaction } from '@tiptap/pm/state';
import Collaboration from '@tiptap/extension-collaboration';
import Image from '@tiptap/extension-image';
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
  /**
   * Stores a pasted or dropped image and returns the URL to show it from, or
   * undefined to skip it. Without this, images are not accepted.
   */
  uploadImage?: (file: File) => Promise<string | undefined>;
}

/** The image files in a paste or drop, in order. */
function imageFiles(list: FileList | null | undefined): File[] {
  return [...(list ?? [])].filter((file) => file.type.startsWith('image/'));
}

/**
 * Creates a Tiptap editor bound to a page's Yjs document. Every edit becomes a
 * Yjs update on `doc`, which the caller sends to the host.
 */
export function createPageEditor({
  element,
  doc,
  uploadImage,
}: PageEditorOptions): Editor {
  /**
   * Uploads images one by one and inserts each at `at`. The position follows
   * edits made while an upload runs, so typing meanwhile can't misplace it.
   */
  const insertImages = async (files: File[], at: number): Promise<void> => {
    let position = at;
    const follow = ({ transaction }: { transaction: Transaction }) => {
      position = transaction.mapping.map(position);
    };
    editor.on('transaction', follow);
    try {
      for (const file of files) {
        const src = await uploadImage?.(file);
        if (!src || editor.isDestroyed) continue;
        position = Math.min(position, editor.state.doc.content.size);
        editor
          .chain()
          .insertContentAt(position, { type: 'image', attrs: { src, alt: '' } })
          .run();
        // An image can't sit inside a paragraph, so Tiptap may place it after
        // the block: continue from where it actually went.
        position = editor.state.selection.to;
      }
    } finally {
      editor.off('transaction', follow);
    }
  };

  const editor: Editor = new Editor({
    element,
    // Styles live in the app's stylesheet so its CSP can forbid inline styles.
    injectCSS: false,
    extensions: [
      // Yjs keeps its own history, so the starter kit's undo stack is off.
      StarterKit.configure({ undoRedo: false }),
      Collaboration.configure({ document: doc, field: PAGE_FRAGMENT }),
      // Images come from uploads only; pasted HTML can't embed data: URLs.
      Image.configure({ allowBase64: false }),
    ],
    editorProps: {
      attributes: { class: 'page-editor', spellcheck: 'true' },
      handlePaste: (view, event) => {
        const files = imageFiles(event.clipboardData?.files);
        if (!uploadImage || files.length === 0) return false;
        void insertImages(files, view.state.selection.from);
        return true;
      },
      handleDrop: (view, event, _slice, moved) => {
        const files = imageFiles(event.dataTransfer?.files);
        if (moved || !uploadImage || files.length === 0) return false;
        event.preventDefault();
        const at = view.posAtCoords({
          left: event.clientX,
          top: event.clientY,
        });
        void insertImages(files, at?.pos ?? view.state.selection.from);
        return true;
      },
    },
  });
  return editor;
}

export { fromBase64, toBase64, UpdateBatcher } from './sync.ts';
export type { Editor } from '@tiptap/core';
