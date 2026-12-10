import type { Editor } from '@tiptap/core';
import type { Node as PMNode, ResolvedPos } from '@tiptap/pm/model';
import {
  TextSelection,
  type EditorState,
  type Transaction,
} from '@tiptap/pm/state';
import {
  absolutePositionToRelativePosition,
  relativePositionToAbsolutePosition,
  ySyncPluginKey,
} from '@tiptap/y-tiptap';
import type * as Y from 'yjs';
import { PAGE_CONTENT_FIELD } from '@ariadne/contracts';

/**
 * Putting blocks into a page at a spot that may move: positions kept as Yjs
 * positions survive edits made meanwhile (typing, undo, another window), so
 * a block that waits for an upload or a prompt still lands where it was
 * asked for.
 */
export function createPlacer(getEditor: () => Editor, doc: Y.Doc) {
  const fragment = doc.getXmlFragment(PAGE_CONTENT_FIELD);
  const mapping = () =>
    ySyncPluginKey.getState(getEditor().state)?.binding.mapping;
  /** A position that survives edits made meanwhile, here or elsewhere. */
  const remember = (pos: number) => {
    const map = mapping();
    return map
      ? absolutePositionToRelativePosition(pos, fragment, map)
      : undefined;
  };
  const recall = (spot: ReturnType<typeof remember>): number | null => {
    const map = mapping();
    return spot && map
      ? relativePositionToAbsolutePosition(doc, fragment, spot, map)
      : null;
  };

  /** Inserts a block node at or next to `pos`. Returns the position after it. */
  const insertBlockAt = (pos: number, node: PMNode): number => {
    const { state, view } = getEditor();
    const $pos = state.doc.resolve(Math.min(pos, state.doc.content.size));
    const onLine = replaceEmptyLine(state, $pos, node);
    if (onLine) {
      view.dispatch(onLine);
      return $pos.before() + node.nodeSize;
    }
    const at = besideLine($pos);
    try {
      const tr = state.tr.insert(at, node);
      if (tr.docChanged) {
        view.dispatch(tr);
        return at + node.nodeSize;
      }
    } catch {
      // Not allowed there (an odd nesting): fall through to the end.
    }
    const end = state.doc.content.size;
    view.dispatch(state.tr.insert(end, node));
    return end + node.nodeSize;
  };

  return { remember, recall, insertBlockAt };
}

/**
 * On an empty line, the block takes the line's place. When the cursor was
 * on that line it moves past the block, so typing goes on below it instead
 * of replacing it. Undefined when `$pos` is not on an empty line, or the
 * block is not allowed there.
 */
function replaceEmptyLine(
  state: EditorState,
  $pos: ResolvedPos,
  node: PMNode,
): Transaction | undefined {
  if (!$pos.parent.isTextblock || $pos.parent.content.size > 0) return;
  let tr: Transaction;
  try {
    tr = state.tr.replaceWith($pos.before(), $pos.after(), node);
  } catch {
    // Not allowed there: the caller inserts next to the line instead.
    return undefined;
  }
  if (!tr.docChanged || !tr.doc.nodeAt($pos.before())?.eq(node)) return;
  const { from } = state.selection;
  if (from >= $pos.before() && from <= $pos.after()) {
    const after = $pos.before() + node.nodeSize;
    if (!tr.doc.resolve(after).nodeAfter?.isTextblock) {
      tr.insert(after, state.schema.nodes.paragraph!.create());
    }
    tr.setSelection(TextSelection.create(tr.doc, after + 1));
  }
  return tr;
}

/** Where a block goes for `$pos`: before or after the paragraph it is in. */
function besideLine($pos: ResolvedPos): number {
  if (!$pos.parent.isTextblock) return $pos.pos;
  return $pos.parentOffset === 0 && $pos.parent.content.size > 0
    ? $pos.before()
    : $pos.after();
}
