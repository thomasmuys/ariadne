import { fileIdFromUrl } from '@ariadne/contracts';
import Image from '@tiptap/extension-image';

/** True for image sources a page may show: files stored by the host. */
export const isStoredImageSource = (src: unknown): src is string =>
  typeof src === 'string' && fileIdFromUrl(src) !== undefined;

/**
 * Images in pages. Only `ariadne-file:` sources are accepted. Pasted HTML
 * could otherwise point at `file:` URLs, which a page loaded from disk may
 * fetch (on Windows, from a remote share, leaking credentials).
 */
export const PageImage = Image.extend({
  parseHTML() {
    return [
      {
        tag: 'img[src]',
        getAttrs: (element) =>
          isStoredImageSource(element.getAttribute('src')) ? null : false,
      },
    ];
  },

  // No markdown shortcut: typing ![](url) must not add an outside image.
  addInputRules() {
    return [];
  },

  renderHTML({ HTMLAttributes }) {
    // Content can also come from other clients or agents: check again here.
    const { src, ...rest } = HTMLAttributes as Record<string, unknown>;
    return [
      'img',
      isStoredImageSource(src)
        ? { ...rest, src }
        : { ...rest, alt: rest.alt ?? '' },
    ];
  },
}).configure({ allowBase64: false });
