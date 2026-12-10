import { COMMENT_MARK } from '@ariadne/contracts';
import { Mark, type Editor } from '@tiptap/core';
import type { Fragment, Node as PMNode } from '@tiptap/pm/model';
import { ReplaceStep } from '@tiptap/pm/transform';
import {
  Plugin,
  PluginKey,
  TextSelection,
  type EditorState,
} from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import {
  absolutePositionToRelativePosition,
  relativePositionToAbsolutePosition,
  ySyncPluginKey,
  yUndoPluginKey,
} from '@tiptap/y-tiptap';
import type * as Y from 'yjs';

export { COMMENT_MARK };

/** Longest passage text handed to the app, in characters. */
const MAX_QUOTE = 2000;

export interface CommentOptions {
  /** Called with the open threads under a click in the text. */
  openThreads: (ids: string[]) => void;
}

/** A spot that survives edits, here or arriving from elsewhere. */
type Spot =
  { kind: 'y'; pos: Y.RelativePosition } | { kind: 'pm'; pos: number };

interface CommentState {
  /** Threads whose passages are highlighted: the open ones. */
  open: ReadonlySet<string>;
  /** The thread the side panel has selected. */
  active: string | null;
  /** The passage of a comment being written, until it is saved. */
  pending: { from: Spot; to: Spot } | null;
  decorations: DecorationSet;
}

type Meta =
  | { kind: 'threads'; open: ReadonlySet<string>; active: string | null }
  | { kind: 'pending'; pending: CommentState['pending'] };

export const commentKey = new PluginKey<CommentState>('comments');

/** Thread ids of the comment marks on a text node. */
function threadIds(node: PMNode): string[] {
  return node.marks
    .filter((mark) => mark.type.name === COMMENT_MARK)
    .map((mark) => mark.attrs.threadId as unknown)
    .filter((id): id is string => typeof id === 'string');
}

/** True when inserted content carries a comment mark. */
function touchesComments(content: Fragment): boolean {
  let found = false;
  content.descendants((node) => {
    if (found) return false;
    if (node.marks.some((mark) => mark.type.name === COMMENT_MARK)) {
      found = true;
    }
    return !found;
  });
  return found;
}

function highlights(
  doc: PMNode,
  open: ReadonlySet<string>,
  active: string | null,
): DecorationSet {
  if (open.size === 0) return DecorationSet.empty;
  const found: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (!node.isText) return;
    const ids = threadIds(node).filter((id) => open.has(id));
    if (ids.length === 0) return;
    found.push(
      Decoration.inline(pos, pos + node.nodeSize, {
        class:
          active !== null && ids.includes(active)
            ? 'comment-passage is-active'
            : 'comment-passage',
      }),
    );
  });
  return DecorationSet.create(doc, found);
}

function binding(state: EditorState) {
  return ySyncPluginKey.getState(state)?.binding as
    | { type: Y.XmlFragment; doc: Y.Doc; mapping: Map<unknown, unknown> }
    | undefined;
}

function remember(state: EditorState, pos: number): Spot {
  const yjs = binding(state);
  return yjs
    ? {
        kind: 'y',
        pos: absolutePositionToRelativePosition(
          pos,
          yjs.type,
          yjs.mapping as never,
        ),
      }
    : { kind: 'pm', pos };
}

function recall(state: EditorState, spot: Spot): number | null {
  if (spot.kind === 'pm') return spot.pos;
  const yjs = binding(state);
  if (!yjs) return null;
  return relativePositionToAbsolutePosition(
    yjs.doc,
    yjs.type,
    spot.pos,
    yjs.mapping as never,
  );
}

/** Where the comment being written is now, or null if it is gone. */
function pendingRange(state: EditorState): { from: number; to: number } | null {
  const pending = commentKey.getState(state)?.pending;
  if (!pending) return null;
  const from = recall(state, pending.from);
  const to = recall(state, pending.to);
  if (from === null || to === null || to <= from) return null;
  const size = state.doc.content.size;
  return { from: Math.max(0, from), to: Math.min(size, to) };
}

/**
 * Comments on passages. The passage carries a `comment` mark with its
 * thread's id, so it moves with the text and is undone with it. The mark
 * itself shows nothing: only threads the app says are open get highlighted,
 * so a resolved or deleted thread leaves no trace.
 */
export const CommentMark = Mark.create<CommentOptions>({
  name: COMMENT_MARK,
  // Passages may overlap: each thread keeps its own mark.
  excludes: '',
  inclusive: false,
  spanning: true,

  addOptions() {
    return { openThreads: () => {} };
  },

  addAttributes() {
    return {
      threadId: {
        default: null,
        renderHTML: (attributes) => ({
          'data-comment': attributes.threadId as string,
        }),
      },
    };
  },

  // Never read from HTML: a copied passage must not start a second anchor
  // for the same thread when pasted.
  parseHTML() {
    return [];
  },

  renderHTML({ HTMLAttributes }) {
    return ['span', HTMLAttributes, 0];
  },

  addProseMirrorPlugins() {
    const { openThreads } = this.options;
    return [
      new Plugin<CommentState>({
        key: commentKey,
        state: {
          init: () => ({
            open: new Set(),
            active: null,
            pending: null,
            decorations: DecorationSet.empty,
          }),
          apply(tr, value, _old, state) {
            const meta = tr.getMeta(commentKey) as Meta | undefined;
            let next = value;
            if (meta?.kind === 'threads') {
              next = { ...next, open: meta.open, active: meta.active };
            } else if (meta?.kind === 'pending') {
              next = { ...next, pending: meta.pending };
            } else if (!tr.docChanged) {
              return value;
            }
            const pending = next.pending;
            if (
              tr.docChanged &&
              meta?.kind !== 'pending' &&
              pending?.from.kind === 'pm' &&
              pending.to.kind === 'pm'
            ) {
              // Without Yjs (tests), follow the passage through the edit.
              next = {
                ...next,
                pending: {
                  from: {
                    kind: 'pm',
                    pos: tr.mapping.map(pending.from.pos, 1),
                  },
                  to: { kind: 'pm', pos: tr.mapping.map(pending.to.pos, -1) },
                },
              };
            }
            // Typing only moves highlights; walk the page again only when
            // comment marks may have changed or the whole page was replaced
            // (changes from elsewhere arrive that way).
            const rebuild =
              meta?.kind === 'threads' ||
              tr.getMeta(ySyncPluginKey) !== undefined ||
              tr.steps.some(
                (step) =>
                  !(step instanceof ReplaceStep) ||
                  touchesComments(step.slice.content),
              );
            return {
              ...next,
              decorations: rebuild
                ? highlights(state.doc, next.open, next.active)
                : next.decorations.map(tr.mapping, state.doc),
            };
          },
        },
        props: {
          decorations(state) {
            const value = commentKey.getState(state);
            if (!value) return null;
            const pending = pendingRange(state);
            if (!pending) return value.decorations;
            return value.decorations.add(state.doc, [
              Decoration.inline(pending.from, pending.to, {
                class: 'comment-passage is-pending',
              }),
            ]);
          },
          handleDOMEvents: {
            // From the DOM: other plugins' click handlers may claim the
            // click first, and the marks around a click are its ancestors.
            click(view, event) {
              const open = commentKey.getState(view.state)?.open;
              if (!open || open.size === 0) return false;
              const ids: string[] = [];
              let at = event.target instanceof Element ? event.target : null;
              while (at && at !== view.dom) {
                const id = at.getAttribute('data-comment');
                if (id && open.has(id) && !ids.includes(id)) ids.push(id);
                at = at.parentElement;
              }
              if (ids.length > 0) openThreads(ids);
              return false;
            },
          },
        },
      }),
    ];
  },
});

/** Highlights the passages of `open` threads, `active` the strongest. */
export function setCommentThreads(
  editor: Editor,
  open: Iterable<string>,
  active: string | null = null,
): void {
  if (editor.isDestroyed) return;
  const meta: Meta = { kind: 'threads', open: new Set(open), active };
  editor.view.dispatch(
    editor.state.tr.setMeta(commentKey, meta).setMeta('addToHistory', false),
  );
}

/**
 * Starts a comment on the selected text: keeps the passage highlighted while
 * the comment is written, and returns its text. Undefined when nothing (or
 * only space) is selected.
 */
export function beginComment(editor: Editor): { quote: string } | undefined {
  if (editor.isDestroyed) return undefined;
  const { state } = editor;
  const { from, to, empty } = state.selection;
  if (empty) return undefined;
  const quote = state.doc
    .textBetween(from, to, ' ', ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!quote) return undefined;
  const meta: Meta = {
    kind: 'pending',
    pending: { from: remember(state, from), to: remember(state, to) },
  };
  editor.view.dispatch(
    state.tr.setMeta(commentKey, meta).setMeta('addToHistory', false),
  );
  return {
    quote:
      quote.length > MAX_QUOTE ? `${quote.slice(0, MAX_QUOTE - 1)}…` : quote,
  };
}

/** True while a comment is being written. */
export function commentPending(editor: Editor): boolean {
  return !editor.isDestroyed && !!commentKey.getState(editor.state)?.pending;
}

/** Drops the comment being written. */
export function cancelComment(editor: Editor): void {
  if (!commentPending(editor)) return;
  const meta: Meta = { kind: 'pending', pending: null };
  editor.view.dispatch(
    editor.state.tr.setMeta(commentKey, meta).setMeta('addToHistory', false),
  );
}

/** Whether any text lies between `from` and `to`. */
function hasText(doc: PMNode, from: number, to: number): boolean {
  let found = false;
  doc.nodesBetween(from, to, (node) => {
    found ||= node.isText;
    return !found;
  });
  return found;
}

/**
 * Marks the passage of the comment being written with `threadId`, where it
 * is now, as one undo step. False when the passage is gone.
 */
export function commitComment(editor: Editor, threadId: string): boolean {
  if (editor.isDestroyed) return false;
  const range = pendingRange(editor.state);
  const clear: Meta = { kind: 'pending', pending: null };
  const type = editor.schema.marks[COMMENT_MARK];
  if (!range || !type) {
    cancelComment(editor);
    return false;
  }
  if (!hasText(editor.state.doc, range.from, range.to)) {
    cancelComment(editor);
    return false;
  }
  const undo = yUndoPluginKey.getState(editor.state)?.undoManager;
  undo?.stopCapturing();
  editor.view.dispatch(
    editor.state.tr
      .addMark(range.from, range.to, type.create({ threadId }))
      .setMeta(commentKey, clear),
  );
  undo?.stopCapturing();
  return true;
}

/**
 * Takes thread `threadId`'s mark off its passage, as when its thread could
 * not be stored. Not an undo step of its own.
 */
export function removeComment(editor: Editor, threadId: string): void {
  if (editor.isDestroyed) return;
  const type = editor.schema.marks[COMMENT_MARK];
  if (!type) return;
  const tr = editor.state.tr;
  editor.state.doc.descendants((node, pos) => {
    if (!node.isText) return;
    for (const mark of node.marks) {
      if (mark.type === type && mark.attrs.threadId === threadId) {
        tr.removeMark(pos, pos + node.nodeSize, mark);
      }
    }
  });
  if (tr.docChanged) editor.view.dispatch(tr.setMeta('addToHistory', false));
}

/** Where a thread's passage starts and ends now, if it is still there. */
export function commentRange(
  editor: Editor,
  threadId: string,
): { from: number; to: number } | undefined {
  if (editor.isDestroyed) return undefined;
  let range: { from: number; to: number } | undefined;
  editor.state.doc.descendants((node, pos) => {
    if (!node.isText || !threadIds(node).includes(threadId)) return;
    if (!range) range = { from: pos, to: pos + node.nodeSize };
    else range.to = Math.max(range.to, pos + node.nodeSize);
  });
  return range;
}

/**
 * Scrolls a thread's passage into view and puts the cursor at its start,
 * without focusing the editor. False when the passage is gone.
 */
export function revealComment(editor: Editor, threadId: string): boolean {
  const range = commentRange(editor, threadId);
  if (!range) return false;
  const { state } = editor;
  editor.view.dispatch(
    state.tr
      .setSelection(TextSelection.create(state.doc, range.from))
      .setMeta('addToHistory', false)
      .scrollIntoView(),
  );
  return true;
}
