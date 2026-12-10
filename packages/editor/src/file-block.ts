import { FILE_NODE, fileIdFromUrl, type FileId } from '@ariadne/contracts';
import { Node } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { createFileView, type FileShown } from './file-view.ts';

/** What file blocks need from the app. */
export interface FileBlockOptions {
  /** Opens a stored file with the computer's own app. Without it, no button. */
  openFile: ((file: { id: FileId; name: string }) => void) | undefined;
}

const text = (value: unknown) => (typeof value === 'string' ? value : '');

/** A block's attributes as shown, or undefined without a stored file. */
function shownOf(node: PMNode): FileShown | undefined {
  const src = text(node.attrs.src);
  const id = fileIdFromUrl(src);
  if (!id) return undefined;
  const size = Number(node.attrs.size);
  return {
    id,
    src,
    name: text(node.attrs.name) || 'File',
    type: text(node.attrs.type),
    size: Number.isSafeInteger(size) && size > 0 ? size : 0,
  };
}

/**
 * Any file put in a page that is not an image: a PDF to read, a clip to
 * play, or a card to open anything else with. Like images, only files the
 * host stores are accepted; the type only picks the player, since the app
 * serves each file as what its bytes are.
 */
export const FileBlock = Node.create<FileBlockOptions>({
  name: FILE_NODE,
  group: 'block',
  atom: true,
  selectable: true,
  draggable: false,

  addOptions() {
    return { openFile: undefined };
  },

  addAttributes() {
    return {
      src: { default: '' },
      name: { default: '' },
      type: { default: '' },
      size: { default: 0 },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'div[data-file]',
        getAttrs: (element) => {
          const src = element.getAttribute('data-file');
          if (!fileIdFromUrl(src ?? '')) return false;
          return {
            src,
            name: element.getAttribute('data-name') ?? '',
            type: element.getAttribute('data-type') ?? '',
            size: Number(element.getAttribute('data-size')) || 0,
          };
        },
      },
    ];
  },

  renderHTML({ node }) {
    const shown = shownOf(node);
    return [
      'div',
      {
        class: 'file-block',
        'data-file': shown?.src ?? '',
        'data-name': shown?.name ?? '',
        'data-type': shown?.type ?? '',
        'data-size': String(shown?.size ?? 0),
      },
      shown?.name ?? '',
    ];
  },

  renderText({ node }) {
    return shownOf(node)?.name ?? '';
  },

  addNodeView() {
    const { openFile } = this.options;
    return ({ node: initial }) => {
      let shown = shownOf(initial);
      const view = createFileView(shown, { openFile });
      return {
        dom: view.dom,
        update: (next) => {
          if (next.type !== initial.type) return false;
          const nextShown = shownOf(next);
          // Another file needs a fresh player; a rename only redraws the head.
          if (
            nextShown?.src !== shown?.src ||
            nextShown?.type !== shown?.type
          ) {
            return false;
          }
          shown = nextShown;
          if (shown) view.update(shown);
          return true;
        },
        // Its players and buttons are the app's, not the editor's.
        stopEvent: (event) =>
          event.target instanceof Element &&
          event.target.closest('button, audio, video, iframe') !== null,
        ignoreMutation: () => true,
      };
    };
  },
});
