import type { GuidePage } from '../../help/guide.ts';
import { button, el } from '../dom.ts';
import type { GuideHit } from './guide-search.ts';

/** The guide's contents: its groups, each with its pages as links. */
export function contentsList(
  pages: readonly GuidePage[],
  openPage: (path: string) => void,
): HTMLElement {
  const groups = new Map<string, GuidePage[]>();
  for (const page of pages) {
    groups.set(page.group, [...(groups.get(page.group) ?? []), page]);
  }
  const nav = el(
    'nav',
    { className: 'help-contents' },
    ...[...groups].map(([group, inGroup]) =>
      el(
        'section',
        {},
        el('h3', { textContent: group }),
        el(
          'ul',
          {},
          ...inGroup.map((page) =>
            el(
              'li',
              {},
              button(page.label, () => openPage(page.path), {
                className: 'help-link',
              }),
            ),
          ),
        ),
      ),
    ),
  );
  nav.setAttribute('aria-label', 'Help contents');
  return nav;
}

/** Search hits as buttons that open their section, or a line saying none. */
export function hitList(
  hits: readonly GuideHit[],
  query: string,
  openPage: (path: string, anchor?: string) => void,
): HTMLElement {
  if (hits.length === 0) {
    return el('p', {
      className: 'help-status',
      textContent: `Nothing in the guide matches “${query}”.`,
    });
  }
  return el(
    'ul',
    { className: 'help-hits' },
    ...hits.map(({ section, snippet }) => {
      const hit = el(
        'button',
        { type: 'button', className: 'help-hit' },
        el('span', {
          className: 'help-hit-title',
          textContent:
            section.heading === section.pageTitle
              ? section.pageTitle
              : `${section.pageTitle} › ${section.heading}`,
        }),
        el('span', { className: 'help-hit-text', textContent: snippet }),
      );
      hit.addEventListener('click', () =>
        openPage(section.page, section.anchor),
      );
      return el('li', {}, hit);
    }),
  );
}

/**
 * Screenshot URLs for a bundle's images, made on first use: the window's
 * policy shows `blob:` images, never `data:` or files.
 */
export function imageUrls(
  images: Readonly<Record<string, string>>,
): (name: string) => string | undefined {
  const urls = new Map<string, string>();
  return (name) => {
    const data = images[name];
    if (data === undefined) return undefined;
    let url = urls.get(name);
    if (!url) {
      const bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
      url = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
      urls.set(name, url);
    }
    return url;
  };
}
