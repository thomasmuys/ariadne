import type { GuideElement, GuideNode } from '../../help/guide.ts';
import { el } from '../dom.ts';

export interface GuideRenderOptions {
  /** A screenshot's URL by its name, or undefined when it can't show. */
  image(name: string): string | undefined;
  /** Opens a guide page, at a heading when one is named. */
  openPage(page: string, anchor?: string): void;
  /** Opens a link outside the guide in the system browser. */
  openLink(href: string): void;
}

/**
 * A guide page's tree as DOM. Every element is made here from the bundle's
 * allow-listed tags, and text goes in as text, so nothing in the guide is
 * ever read as HTML. Headings keep the published guide's ids, prefixed so
 * they can't clash with the window's own.
 */
export function renderGuide(
  nodes: readonly GuideNode[],
  options: GuideRenderOptions,
): Node[] {
  return nodes.map((node) =>
    typeof node === 'string'
      ? document.createTextNode(node)
      : renderElement(node, options),
  );
}

/** The DOM id a guide heading gets in the window. */
export const headingId = (anchor: string): string => `help-${anchor}`;

function renderElement(
  node: GuideElement,
  options: GuideRenderOptions,
): HTMLElement {
  if (node.tag === 'a') return renderLink(node, options);
  if (node.tag === 'img') {
    const src = node.src === undefined ? undefined : options.image(node.src);
    return src
      ? el('img', { src, alt: node.alt ?? '', loading: 'lazy' })
      : el('span', { className: 'help-missing', textContent: node.alt ?? '' });
  }
  const element = el(node.tag, {}, ...renderGuide(node.children, options));
  if (node.id) element.id = headingId(node.id);
  // A wide table scrolls in its own box and stays a table to screen readers.
  return node.tag === 'table'
    ? el('div', { className: 'help-table' }, element)
    : element;
}

function renderLink(
  node: GuideElement,
  options: GuideRenderOptions,
): HTMLAnchorElement {
  const children = renderGuide(node.children, options);
  const { page, anchor, href } = node;
  if (href !== undefined) {
    const link = el('a', { href, rel: 'noreferrer' }, ...children);
    link.title = `${href} (opens in your browser)`;
    link.addEventListener('click', (event) => {
      event.preventDefault();
      options.openLink(href);
    });
    return link;
  }
  const link = el(
    'a',
    { href: `#${page ?? ''}${anchor ? `#${anchor}` : ''}` },
    ...children,
  );
  link.addEventListener('click', (event) => {
    event.preventDefault();
    if (page !== undefined) options.openPage(page, anchor);
  });
  return link;
}
