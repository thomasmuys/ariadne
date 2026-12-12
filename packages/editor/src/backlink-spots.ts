import { INLINE_OBJECT, type TextRange } from '@ariadne/contracts';
import type { Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { TextSelection } from '@tiptap/pm/state';
import { PAGE_LINK_NODE } from './page-link.ts';

/**
 * Finding the spot a backlink's passage is about: link `at` to a page, or
 * mention `at` of its title, counted the way the host counts them
 * (`apps/host/src/backlinks/`): page order, chips and other inline items
 * as one `INLINE_OBJECT` in a block's text, code blocks left out.
 */

/** Where the `at`-th link to page `pageId` sits in `doc`. */
export function linkSpot(
  doc: PMNode,
  pageId: string,
  at: number,
): TextRange | undefined {
  let seen = 0;
  let spot: TextRange | undefined;
  doc.descendants((node, pos) => {
    if (spot) return false;
    if (node.type.name === PAGE_LINK_NODE && node.attrs.pageId === pageId) {
      if (seen === at) spot = { from: pos, to: pos + node.nodeSize };
      seen += 1;
    }
    return true;
  });
  return spot;
}

/** A text block's text, each inline item that is not text as one object. */
function blockText(block: PMNode): string {
  let text = '';
  block.forEach((child) => {
    text += child.isText ? (child.text ?? '') : INLINE_OBJECT;
  });
  return text;
}

/** Where the `at`-th mention `find` sees sits in `doc`. */
export function mentionSpot(
  doc: PMNode,
  find: (text: string) => TextRange[],
  at: number,
): TextRange | undefined {
  let seen = 0;
  let spot: TextRange | undefined;
  doc.descendants((node, pos) => {
    if (spot) return false;
    if (!node.isTextblock) return true;
    if (node.type.spec.code) return false;
    const ranges = find(blockText(node));
    const range = ranges[at - seen];
    if (range) spot = { from: pos + 1 + range.from, to: pos + 1 + range.to };
    seen += ranges.length;
    return false;
  });
  return spot;
}

/** Selects `spot`, focuses the page and scrolls it to the middle of the view. */
export function revealSpot(editor: Editor, spot: TextRange): void {
  if (editor.isDestroyed) return;
  const { tr } = editor.state;
  const to = Math.min(spot.to, tr.doc.content.size);
  const from = Math.min(spot.from, to);
  editor.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, from, to)));
  editor.view.focus();
  const { node } = editor.view.domAtPos(from);
  const element = node instanceof HTMLElement ? node : node.parentElement;
  element?.scrollIntoView({ block: 'center', inline: 'nearest' });
}
