import {
  DIAGRAM_LANGUAGE,
  MATH_BLOCK_NODE,
  MATH_INLINE_NODE,
} from '@ariadne/contracts';
import { Extension, InputRule, Node, type Editor } from '@tiptap/core';
import type { NodeType } from '@tiptap/pm/model';
import {
  NodeSelection,
  TextSelection,
  type EditorState,
  type Transaction,
} from '@tiptap/pm/state';
import { canSplit } from '@tiptap/pm/transform';
import { createMathView, MATH_EDIT_EVENT } from './math-view.ts';

/*
 * Equations: a block of its own (`$$…$$` in Markdown) or a part of a line
 * (`$…$`), each holding its TeX in `latex`. Typing `$x^2$` makes one in the
 * line, and `$$` then a space on an empty line a block; `/math` and Ctrl+
 * Shift+E make them too. A new empty equation opens its source at once.
 */

/** Asks the view to open the source of the equation at this position. */
const OPEN_META = 'ariadneMathOpen';

/** Opens the source of the equation at `pos` once `tr` is applied. */
function openMathAfter(tr: Transaction, pos: number): Transaction {
  return tr.setMeta(OPEN_META, pos);
}

/** Opens the source of the equation now at `pos`, if there is one. */
function openMathAt(editor: Editor, pos: number): boolean {
  const name = editor.state.doc.nodeAt(pos)?.type.name;
  if (name !== MATH_BLOCK_NODE && name !== MATH_INLINE_NODE) return false;
  editor.view.nodeDOM(pos)?.dispatchEvent(new CustomEvent(MATH_EDIT_EVENT));
  return true;
}

/** Enter on a selected equation opens its source. */
function openSelected(editor: Editor): boolean {
  const { selection } = editor.state;
  if (!(selection instanceof NodeSelection) || !editor.isEditable) return false;
  return openMathAt(editor, selection.from);
}

/**
 * The equations' keys, ahead of the editor's own Enter, which would put a
 * line next to a selected block instead.
 */
const MathKeys = Extension.create({
  name: 'mathKeys',
  priority: 1000,

  addKeyboardShortcuts() {
    return {
      Enter: ({ editor }) => openSelected(editor),
      'Mod-Shift-e': ({ editor }) => insertInlineMath(editor),
    };
  },
});

/** The TeX in an element a page was copied from. */
const latexFrom = (element: HTMLElement) => ({
  latex: element.getAttribute('data-latex') ?? element.textContent,
});

/** The text a copied equation leaves as plain text, as in Markdown. */
const inlineText = (latex: unknown) =>
  `$${typeof latex === 'string' ? latex : ''}$`;

/** An equation inside a line of text. */
export const MathInline = Node.create({
  name: MATH_INLINE_NODE,
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return { latex: { default: '', rendered: false } };
  },

  parseHTML() {
    return [{ tag: 'span[data-math-inline]', getAttrs: latexFrom }];
  },

  renderHTML({ node }) {
    const latex = String(node.attrs.latex ?? '');
    return [
      'span',
      { 'data-math-inline': '', 'data-latex': latex },
      inlineText(latex),
    ];
  },

  renderText: ({ node }) => inlineText(node.attrs.latex),

  addNodeView() {
    return ({ editor, node, getPos }) =>
      createMathView({ editor, node, getPos, display: false });
  },

  addInputRules() {
    return [
      new InputRule({
        // `$x$`: not after `\` or `$`, and no space just inside.
        find: /(?<![\\$])\$([^\s$](?:[^$\n]{0,500}[^\s$\\])?)\$$/,
        handler: ({ state, range, match }) => {
          const latex = match[1] ?? '';
          state.tr.replaceWith(
            range.from,
            range.to,
            this.type.create({ latex }),
          );
        },
      }),
    ];
  },

  onTransaction({ transaction }) {
    const pos = transaction.getMeta(OPEN_META) as unknown;
    if (typeof pos === 'number') openMathAt(this.editor, pos);
  },
});

/** An equation on its own, centred. */
export const MathBlock = Node.create({
  name: MATH_BLOCK_NODE,
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes() {
    return { latex: { default: '', rendered: false } };
  },

  parseHTML() {
    return [{ tag: 'div[data-math-block]', getAttrs: latexFrom }];
  },

  renderHTML({ node }) {
    const latex = String(node.attrs.latex ?? '');
    return ['div', { 'data-math-block': '', 'data-latex': latex }, latex];
  },

  renderText: ({ node }) =>
    `$$\n${typeof node.attrs.latex === 'string' ? node.attrs.latex : ''}\n$$`,

  addNodeView() {
    return ({ editor, node, getPos }) =>
      createMathView({ editor, node, getPos, display: true });
  },

  addInputRules() {
    return [
      new InputRule({
        // `$$` and a space alone on a line.
        find: /^\$\$\s$/,
        handler: ({ state, range }) => {
          const tr = state.tr.delete(range.from, range.to);
          blockInPlace(tr, this.type);
        },
      }),
    ];
  },
});

/**
 * Puts an empty block equation on the cursor's line when that line is
 * empty, or below it, and asks for its source to open.
 */
export function blockInPlace(tr: Transaction, type: NodeType): boolean {
  const { $from } = tr.selection;
  const node = type.create();
  const line = $from.parent;
  const depth = $from.depth;
  const empty = line.isTextblock && line.content.size === 0 && depth > 0;
  const start = $from.before(depth);
  if (
    empty &&
    $from
      .node(depth - 1)
      .canReplaceWith($from.index(depth - 1), $from.index(depth - 1) + 1, type)
  ) {
    tr.replaceWith(start, start + line.nodeSize, node);
    openMathAfter(tr, start);
    return true;
  }
  const after = depth > 0 ? $from.after(depth) : $from.pos;
  try {
    tr.insert(after, node);
  } catch {
    return false;
  }
  openMathAfter(tr, after);
  return true;
}

/**
 * Puts an equation at the cursor, with the selected text as its TeX, and
 * opens its source when it starts empty.
 */
export function insertInlineMath(editor: Editor): boolean {
  const { state } = editor;
  const type = state.schema.nodes[MATH_INLINE_NODE];
  if (!type || !editor.isEditable || !canInsertInline(state, type)) {
    return false;
  }
  const { from, to } = state.selection;
  const latex = state.doc.textBetween(from, to, ' ').trim();
  const tr = state.tr.replaceWith(from, to, type.create({ latex }));
  if (!latex) openMathAfter(tr, from);
  editor.view.dispatch(tr.scrollIntoView());
  return true;
}

/** Whether an equation can go in place of the selection (not in code). */
function canInsertInline(state: EditorState, type: NodeType): boolean {
  const { $from, $to } = state.selection;
  if ($from.parent !== $to.parent || $from.parent.type.spec.code) return false;
  return $from.parent.canReplaceWith($from.index(), $to.index(), type);
}

type MathCommand = 'math' | 'inlineMath' | 'diagram';

/** Only offer commands that fit the current line and its container. */
export function canInsertMath(editor: Editor, kind: MathCommand): boolean {
  if (editor.isDestroyed || !editor.isEditable) return false;
  const { state } = editor;
  const { $from, from } = state.selection;
  const line = $from.parent;
  if (!line.isTextblock || line.type.spec.code) return false;
  if (kind === 'inlineMath') {
    return canInsertInline(state, state.schema.nodes[MATH_INLINE_NODE]!);
  }
  const type =
    state.schema.nodes[kind === 'math' ? MATH_BLOCK_NODE : 'codeBlock']!;
  const offset = $from.parentOffset;
  if (offset > 0 && offset < line.content.size && !canSplit(state.doc, from))
    return false;
  const index = $from.index(-1) + (offset === 0 ? 0 : 1);
  const end = line.content.size === 0 ? index + 1 : index;
  return $from.node(-1).canReplaceWith(index, end, type);
}

/** Keep both halves of a line split by a block equation or diagram. */
export function insertMath(editor: Editor, kind: MathCommand): boolean {
  if (!canInsertMath(editor, kind)) return false;
  if (kind === 'inlineMath') return insertInlineMath(editor);
  const { state } = editor;
  const { $from, from } = state.selection;
  const block =
    kind === 'math'
      ? state.schema.node(MATH_BLOCK_NODE)
      : state.schema.node('codeBlock', { language: DIAGRAM_LANGUAGE });
  const tr = state.tr;
  const size = $from.parent.content.size;
  let pos = $from.parentOffset === 0 ? $from.before() : $from.after();
  if ($from.parentOffset > 0 && $from.parentOffset < size) {
    tr.split(from);
    pos = from + 1;
  }
  tr.replaceWith(pos, size === 0 ? $from.after() : pos, block);
  if (kind === 'math') {
    tr.setSelection(NodeSelection.create(tr.doc, pos));
    openMathAfter(tr, pos);
  } else {
    tr.setSelection(TextSelection.create(tr.doc, pos + 1));
  }
  editor.view.dispatch(tr.scrollIntoView());
  return true;
}

/** Both kinds of equation and their keys, for the page's extensions. */
export const MathNodes = [MathInline, MathBlock, MathKeys];
