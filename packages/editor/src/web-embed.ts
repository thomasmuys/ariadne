import {
  DEFAULT_WEB_EMBED_HEIGHT,
  WEB_EMBED_NODE,
  webEmbedFromHref,
  webEmbedHeight,
  webEmbedHref,
  webUrl,
  type WebEmbed as WebEmbedValue,
} from '@ariadne/contracts';
import { Node } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { CreatePicker } from './editor-options.ts';
import { createWebEmbedView } from './web-embed-view.ts';

/** What web embeds need from the app. */
export interface WebEmbedOptions {
  /** Opens an embed's address in a browser tab. Without it, no button. */
  openWebPage: ((url: string) => void) | undefined;
  /** Makes an embed's height menu. Without it, no menu. */
  createPicker: CreatePicker | undefined;
}

const embedOf = (node: PMNode): WebEmbedValue => ({
  url: webUrl(node.attrs.url) ?? '',
  height: webEmbedHeight(node.attrs.height),
});

/**
 * A live web page in a page, at a height the user picks. It runs in a view
 * of its own, apart from the app and from the user's browsing (see
 * `createWebEmbedView`); without a web address it shows nothing to load.
 */
export const WebEmbed = Node.create<WebEmbedOptions>({
  name: WEB_EMBED_NODE,
  group: 'block',
  atom: true,
  selectable: true,
  draggable: false,

  addOptions() {
    return { openWebPage: undefined, createPicker: undefined };
  },

  addAttributes() {
    return {
      url: { default: '' },
      height: { default: DEFAULT_WEB_EMBED_HEIGHT },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'div[data-web-embed]',
        getAttrs: (element) =>
          webEmbedFromHref(element.getAttribute('data-web-embed') ?? '') ??
          false,
      },
    ];
  },

  renderHTML({ node }) {
    const embed = embedOf(node);
    return [
      'div',
      { class: 'web-embed', 'data-web-embed': webEmbedHref(embed) },
      embed.url,
    ];
  },

  renderText({ node }) {
    return embedOf(node).url;
  },

  addNodeView() {
    const { openWebPage, createPicker } = this.options;
    return ({ node: initial, editor, getPos }) => {
      let node = initial;
      const dom = document.createElement('div');
      if (!webUrl(node.attrs.url)) {
        dom.className = 'web-embed missing';
        dom.textContent = 'A web page without a web address';
        return { dom };
      }
      const view = createWebEmbedView(embedOf(node), {
        openWebPage,
        createPicker,
        editable: () => editor.isEditable,
        setHeight: (height) => {
          const pos = getPos();
          if (!editor.isEditable || pos === undefined) return false;
          if (editor.state.doc.nodeAt(pos) !== node) return false;
          editor.view.dispatch(
            editor.state.tr.setNodeMarkup(pos, undefined, {
              ...node.attrs,
              height: webEmbedHeight(height),
            }),
          );
          return true;
        },
      });
      // `setEditable` redraws no node view, but it does send `update`.
      const followEditable = () => view.followEditable();
      editor.on('update', followEditable);
      return {
        dom: view.dom,
        update: (next) => {
          if (next.type !== node.type || !webUrl(next.attrs.url)) return false;
          node = next;
          view.update(embedOf(node));
          return true;
        },
        // Its controls are the app's, not the editor's, and so are the
        // size menu's list (a listbox beside it) and the page.
        stopEvent: (event) =>
          event.target instanceof Element &&
          event.target.closest('button, [role="listbox"], webview') !== null,
        ignoreMutation: () => true,
        destroy: () => {
          editor.off('update', followEditable);
          view.destroy();
        },
      };
    };
  },
});
