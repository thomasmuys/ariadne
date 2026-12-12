import { el } from '../../dom.ts';
import {
  parseMarkdown,
  type Inline,
  type LinkTarget,
} from '../state/markdown.ts';

/** Opens what a link in a reply points to. */
export type OpenLink = (target: LinkTarget) => void;

/** A link that opens a page, a task or a web page when clicked. */
export function itemLink(
  text: string,
  destination: LinkTarget | { kind: 'web'; id: string },
  open: OpenLink,
): HTMLAnchorElement {
  const target =
    destination.kind === 'web' && 'id' in destination
      ? { kind: 'web' as const, url: destination.id }
      : destination;
  const link = el('a', {
    textContent: text || 'Untitled',
    href:
      target.kind === 'web'
        ? target.url
        : `ariadne:${target.kind}/${target.kind === 'file' ? encodeURIComponent(target.id) : target.id}`,
  });
  link.addEventListener('click', (event) => {
    event.preventDefault();
    open(target);
  });
  return link;
}

function inlineNodes(inlines: Inline[], open: OpenLink): (Node | string)[] {
  return inlines.map((inline) => {
    switch (inline.kind) {
      case 'text':
        return inline.text;
      case 'strong':
        return el('strong', { textContent: inline.text });
      case 'em':
        return el('em', { textContent: inline.text });
      case 'code':
        return el('code', { textContent: inline.text });
      case 'link':
        return itemLink(inline.text, inline.target, open);
    }
  });
}

/** A reply's Markdown as elements, built without HTML. */
export function richText(text: string, open: OpenLink): HTMLElement {
  const blocks = parseMarkdown(text).map((block) => {
    switch (block.kind) {
      case 'paragraph':
        return el('p', {}, ...inlineNodes(block.inlines, open));
      case 'heading':
        return el('h3', {}, ...inlineNodes(block.inlines, open));
      case 'code':
        return el('pre', {}, el('code', { textContent: block.text }));
      case 'list':
        return el(
          block.ordered ? 'ol' : 'ul',
          {},
          ...block.items.map((item) =>
            el('li', {}, ...inlineNodes(item, open)),
          ),
        );
    }
  });
  return el('div', { className: 'chat-text' }, ...blocks);
}
