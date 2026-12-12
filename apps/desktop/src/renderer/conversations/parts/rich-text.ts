import { button, el } from '../../dom.ts';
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
  target: LinkTarget,
  open: OpenLink,
): HTMLAnchorElement {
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

type CopyText = (text: string) => Promise<void>;

function codeBlock(text: string, key: string, copyText: CopyText): HTMLElement {
  const copy = button(
    'Copy',
    () => {
      copy.textContent = 'Copying…';
      void copyText(text).then(
        () => {
          copy.textContent = 'Copied';
        },
        () => {
          copy.textContent = 'Copy failed. Retry';
        },
      );
    },
    { className: 'quiet small', title: 'Copy code' },
  );
  copy.dataset.focusKey = key;
  copy.setAttribute('aria-live', 'polite');
  return el(
    'div',
    { className: 'chat-code' },
    copy,
    el('pre', {}, el('code', { textContent: text })),
  );
}

/** A reply's Markdown as elements, built without HTML. */
export function richText(
  text: string,
  open: OpenLink,
  copyText: CopyText,
  id: number | 'live',
): HTMLElement {
  const blocks = parseMarkdown(text).map((block, index) => {
    switch (block.kind) {
      case 'paragraph':
        return el('p', {}, ...inlineNodes(block.inlines, open));
      case 'heading':
        return el('h3', {}, ...inlineNodes(block.inlines, open));
      case 'code':
        return codeBlock(
          block.text,
          `copy-${String(id)}-${String(index)}`,
          copyText,
        );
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
