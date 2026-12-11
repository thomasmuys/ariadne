import type { Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { TextSelection } from '@tiptap/pm/state';
import { COLUMN_LIST_NODE } from './column-moves.ts';

/** The most headings an outline lists; a page past this lists its first ones. */
export const MAX_OUTLINE_HEADINGS = 500;

/** The longest heading text an outline shows; longer text is cut. */
const MAX_HEADING_TEXT = 200;

/** One heading in a page's outline. */
export interface OutlineHeading {
  /** 1 to 3, as in the page. */
  readonly level: number;
  readonly text: string;
  /** Where the heading starts in the document. */
  readonly pos: number;
}

/**
 * The headings at the top of the page and in its columns (column by
 * column), in order. Headings inside a toggle or callout are left out: a
 * folded toggle hides them.
 */
export function outlineHeadings(doc: PMNode): OutlineHeading[] {
  const found: OutlineHeading[] = [];
  const visit = (node: PMNode, pos: number) => {
    if (node.type.name === COLUMN_LIST_NODE) {
      node.forEach((column, columnOffset) => {
        const columnStart = pos + 1 + columnOffset + 1;
        column.forEach((child, offset) => visit(child, columnStart + offset));
      });
      return;
    }
    if (node.type.name !== 'heading' || found.length >= MAX_OUTLINE_HEADINGS)
      return;
    const level = Number(node.attrs.level);
    found.push({
      level: Number.isInteger(level) ? Math.min(Math.max(level, 1), 3) : 1,
      text: node.textContent.slice(0, MAX_HEADING_TEXT).trim(),
      pos,
    });
  };
  doc.forEach(visit);
  return found;
}

/** The element that shows the heading at `pos`, if it is still a heading. */
export function headingElement(
  editor: Editor,
  pos: number,
): HTMLElement | undefined {
  if (editor.isDestroyed) return undefined;
  const { doc } = editor.state;
  if (pos < 0 || pos >= doc.content.size) return undefined;
  if (doc.nodeAt(pos)?.type.name !== 'heading') return undefined;
  const dom = editor.view.nodeDOM(pos);
  return dom instanceof HTMLElement ? dom : undefined;
}

/**
 * Puts the cursor at the start of the heading at `pos` and focuses the
 * page, without scrolling: the caller scrolls the heading to the top.
 * False when there is no heading there any more.
 */
export function placeCursorAtHeading(editor: Editor, pos: number): boolean {
  if (!headingElement(editor, pos)) return false;
  const { tr } = editor.state;
  editor.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, pos + 1)));
  editor.view.focus();
  return true;
}
