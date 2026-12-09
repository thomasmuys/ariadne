import { PAGE_CONTENT_FIELD } from '@ariadne/contracts';
import { Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import Collaboration from '@tiptap/extension-collaboration';
import StarterKit from '@tiptap/starter-kit';
import {
  absolutePositionToRelativePosition,
  relativePositionToAbsolutePosition,
  ySyncPluginKey,
} from '@tiptap/y-tiptap';
import type * as Y from 'yjs';
import { PageImage } from './image.ts';
import { parseVideoUrl, VideoEmbed } from './video.ts';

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
  /** Called when an uploaded image could not be inserted. */
  onImageError?: (error: unknown) => void;
}

/** The image files in a paste or drop, in order. */
function imageFiles(list: FileList | null | undefined): File[] {
  return [...(list ?? [])].filter((file) => file.type.startsWith('image/'));
}

/**
 * True when a paste is just an image. Office apps put a picture of the copied
 * cells or text next to the real content: that paste must stay text.
 */
export function isImageOnlyPaste(data: DataTransfer | null): boolean {
  if (!data || imageFiles(data.files).length === 0) return false;
  if (data.getData('text/plain').trim()) return false;
  const html = data.getData('text/html');
  if (!html) return true;
  // Only an <img> (as browsers add when copying an image) and no other text.
  const text = html
    .replace(/<img\b[^>]*>/gi, '')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .trim();
  return text === '';
}

/** The video in a paste that is just one video link, if any. */
export function videoOnlyPaste(data: DataTransfer | null) {
  const text = data?.getData('text/plain').trim();
  if (!text || /\s/.test(text)) return undefined;
  return parseVideoUrl(text);
}

/**
 * Creates a Tiptap editor bound to a page's Yjs document. Every edit becomes a
 * Yjs update on `doc`, which the caller sends to the host.
 */
export function createPageEditor({
  element,
  doc,
  uploadImage,
  onImageError = (error) =>
    console.error('[editor] image insert failed', error),
}: PageEditorOptions): Editor {
  /**
   * Uploads images one by one and inserts each at `at`. The spot is kept as a
   * Yjs position, so edits made meanwhile (typing, undo, another window)
   * can't misplace it, and the user's cursor stays where it is.
   */
  const insertImages = async (files: File[], at: number): Promise<void> => {
    const fragment = doc.getXmlFragment(PAGE_FRAGMENT);
    const mapping = () =>
      ySyncPluginKey.getState(editor.state)?.binding?.mapping;
    const remember = (pos: number) => {
      const map = mapping();
      return map
        ? absolutePositionToRelativePosition(pos, fragment, map)
        : undefined;
    };
    let spot = remember(at);
    for (const file of files) {
      const src = await uploadImage?.(file);
      if (!src || editor.isDestroyed) continue;
      const map = mapping();
      const found =
        spot && map
          ? relativePositionToAbsolutePosition(doc, fragment, spot, map)
          : null;
      const node = editor.schema.nodes.image!.create({ src, alt: '' });
      const end = insertBlockAt(found ?? editor.state.doc.content.size, node);
      spot = remember(end);
    }
  };

  /** Inserts a block node at or next to `pos`. Returns the position after it. */
  const insertBlockAt = (pos: number, node: PMNode): number => {
    const { state } = editor;
    const $pos = state.doc.resolve(Math.min(pos, state.doc.content.size));
    // Put the block before or after the paragraph it lands in.
    let at = $pos.pos;
    if ($pos.parent.isTextblock) {
      at =
        $pos.parentOffset === 0 && $pos.parent.content.size > 0
          ? $pos.before()
          : $pos.after();
    }
    try {
      const tr = state.tr.insert(at, node);
      if (tr.docChanged) {
        editor.view.dispatch(tr);
        return at + node.nodeSize;
      }
    } catch {
      // Not allowed there (an odd nesting): fall through to the end.
    }
    const end = state.doc.content.size;
    editor.view.dispatch(state.tr.insert(end, node));
    return end + node.nodeSize;
  };

  const editor: Editor = new Editor({
    element,
    // Styles live in the app's stylesheet so its CSP can forbid inline styles.
    injectCSS: false,
    extensions: [
      // Yjs keeps its own history, so the starter kit's undo stack is off.
      // Links open on Ctrl+click later; a plain click edits, as in any editor.
      StarterKit.configure({ undoRedo: false, link: { openOnClick: false } }),
      Collaboration.configure({ document: doc, field: PAGE_FRAGMENT }),
      PageImage,
      VideoEmbed,
    ],
    editorProps: {
      attributes: { class: 'page-editor', spellcheck: 'true' },
      handlePaste: (view, event) => {
        // A pasted YouTube or Vimeo link becomes a player.
        const inCode = view.state.selection.$from.parent.type.spec.code;
        const video = inCode ? undefined : videoOnlyPaste(event.clipboardData);
        if (video) {
          const node = editor.schema.nodes.videoEmbed!.create({
            provider: video.provider,
            videoId: video.id,
            start: video.start,
          });
          insertBlockAt(view.state.selection.from, node);
          return true;
        }
        if (!uploadImage || !isImageOnlyPaste(event.clipboardData)) {
          return false;
        }
        const files = imageFiles(event.clipboardData?.files);
        void insertImages(files, view.state.selection.from).catch(onImageError);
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
        void insertImages(files, at?.pos ?? view.state.selection.from).catch(
          onImageError,
        );
        return true;
      },
    },
  });
  return editor;
}

export { PageImage } from './image.ts';
export { embedSrc, parseVideoUrl, VideoEmbed, watchUrl } from './video.ts';
export { fromBase64, toBase64, UpdateBatcher } from './sync.ts';
export type { Editor } from '@tiptap/core';
