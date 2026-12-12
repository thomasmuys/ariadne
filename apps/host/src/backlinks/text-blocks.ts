import { INLINE_OBJECT, PAGE_CONTENT_FIELD } from '@ariadne/contracts';
import * as Y from 'yjs';

/** Name of the Tiptap node for a link to another page. */
export const PAGE_LINK_NODE = 'pageLink';

/** A chip or other inline item, as a passage shows it. */
interface InlineItem {
  /** The page a page-link chip points at. */
  pageId?: string;
  /** Its words: a chip's stored title, a task's key and title. */
  text: string;
}

/** One text run of a block and where it starts in the block's text. */
interface BlockRun {
  run: Y.XmlText;
  start: number;
}

/**
 * A block of text (a paragraph, heading, list line…) as plain text, with
 * each chip or other inline item as one `INLINE_OBJECT`, the way the
 * editor's `textBetween` reads it, so offsets mean the same on both sides.
 */
export interface TextBlock {
  element: Y.XmlElement;
  text: string;
  /** Inline items by their offset in `text`. */
  items: Map<number, InlineItem>;
  runs: BlockRun[];
  /** A code block: its text can't hold a link. */
  code: boolean;
}

const attribute = (element: Y.XmlElement, name: string): string => {
  const value: unknown = element.getAttribute(name);
  return typeof value === 'string' || typeof value === 'number'
    ? String(value)
    : '';
};

/** What an inline item says in a passage. */
function inlineItem(element: Y.XmlElement): InlineItem {
  if (element.nodeName === 'hardBreak') return { text: ' ' };
  if (element.nodeName === PAGE_LINK_NODE) {
    return {
      pageId: attribute(element, 'pageId'),
      text: attribute(element, 'title'),
    };
  }
  const words =
    attribute(element, 'title') ||
    attribute(element, 'subject') ||
    attribute(element, 'latex');
  return { text: [attribute(element, 'key'), words].filter(Boolean).join(' ') };
}

/** Whether `element` holds text and chips itself, rather than other blocks. */
function holdsText(element: Y.XmlElement): boolean {
  return element
    .toArray()
    .some(
      (child) =>
        child instanceof Y.XmlText ||
        (child instanceof Y.XmlElement && child.nodeName === PAGE_LINK_NODE),
    );
}

/** A text run's plain text; an embedded item counts as one object. */
function runText(run: Y.XmlText): string {
  let text = '';
  for (const op of run.toDelta() as { insert?: unknown }[]) {
    text += typeof op.insert === 'string' ? op.insert : INLINE_OBJECT;
  }
  return text;
}

function readBlock(element: Y.XmlElement): TextBlock {
  let text = '';
  const items = new Map<number, InlineItem>();
  const runs: BlockRun[] = [];
  for (const child of element.toArray()) {
    if (child instanceof Y.XmlText) {
      runs.push({ run: child, start: text.length });
      text += runText(child);
    } else if (child instanceof Y.XmlElement) {
      items.set(text.length, inlineItem(child));
      text += INLINE_OBJECT;
    }
  }
  return {
    element,
    text,
    items,
    runs,
    code: element.nodeName === 'codeBlock',
  };
}

/** Every block of text in a page, in page order. */
export function textBlocks(doc: Y.Doc): TextBlock[] {
  const blocks: TextBlock[] = [];
  const walk = (node: Y.XmlFragment | Y.XmlElement): void => {
    for (const child of node.toArray()) {
      if (!(child instanceof Y.XmlElement)) continue;
      if (holdsText(child)) blocks.push(readBlock(child));
      else walk(child);
    }
  };
  walk(doc.getXmlFragment(PAGE_CONTENT_FIELD));
  return blocks;
}
