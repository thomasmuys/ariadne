import { Node } from '@tiptap/core';
import { isStoredImageSource } from './image.ts';

/** The address, if it is a web link a card may point at. */
export function webUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 2048) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:'
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}

const text = (value: unknown) => (typeof value === 'string' ? value : '');

/** A pasted web link shown as a card with the page's title and image. */
export const LinkCard = Node.create({
  name: 'linkCard',
  group: 'block',
  atom: true,

  addAttributes() {
    return {
      url: { default: '' },
      title: { default: '' },
      description: { default: '' },
      siteName: { default: '' },
      image: { default: '' },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'a[data-link-card]',
        // Ahead of the Link mark, which also matches <a href>.
        priority: 60,
        getAttrs: (element) => {
          const url = webUrl(element.getAttribute('href'));
          if (!url) return false;
          const image = element.querySelector('img')?.getAttribute('src');
          const part = (name: string) =>
            element.querySelector(`.link-card-${name}`)?.textContent ?? '';
          return {
            url,
            title: part('title'),
            description: part('description'),
            siteName: part('site'),
            image: isStoredImageSource(image) ? image : '',
          };
        },
      },
    ];
  },

  renderHTML({ node }) {
    const url = webUrl(node.attrs.url);
    const host = url ? new URL(url).hostname.replace(/^www\./, '') : '';
    const title = text(node.attrs.title) || url || 'Link';
    const description = text(node.attrs.description);
    const site = text(node.attrs.siteName) || host;
    const image = isStoredImageSource(node.attrs.image) ? node.attrs.image : '';
    return [
      'a',
      {
        class: 'link-card',
        'data-link-card': '',
        ...(url ? { href: url } : {}),
        title: url ?? '',
        rel: 'noopener noreferrer',
      },
      [
        'span',
        { class: 'link-card-text' },
        ['span', { class: 'link-card-title' }, title],
        ...(description
          ? [['span', { class: 'link-card-description' }, description]]
          : []),
        ['span', { class: 'link-card-site' }, site],
      ],
      ...(image ? [['img', { src: image, alt: '' }]] : []),
    ];
  },
});
