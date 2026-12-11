import { PAGE_CONTENT_FIELD } from '@ariadne/contracts';
import { Extension, type Editor } from '@tiptap/core';
import {
  DOMSerializer,
  Fragment,
  Slice,
  type Node as PMNode,
} from '@tiptap/pm/model';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import {
  absolutePositionToRelativePosition,
  prosemirrorToYDoc,
  relativePositionToAbsolutePosition,
  ySyncPluginKey,
  yXmlFragmentToProseMirrorFragment,
} from '@tiptap/y-tiptap';
import * as Y from 'yjs';
import { asAssistant } from './sync.ts';
import { oneUndoStep } from './undo-step.ts';

/*
 * Ask AI in the editor: the selected text goes out as page content, the
 * suggestion comes back as page content, and taking it is one undo step
 * that the page's History names as the assistant's. While the suggestion
 * shows, the text it would replace stays marked and follows every edit,
 * here or from another window.
 */

export interface TextRange {
  from: number;
  to: number;
}

/** Yjs positions of the held text, which survive edits from elsewhere. */
interface Anchors {
  from: Y.RelativePosition;
  to: Y.RelativePosition;
}

interface Held {
  range: TextRange;
  anchors: Anchors | undefined;
}

const key = new PluginKey<Held | null>('rewriteTarget');

/** The editor's Yjs binding: its document, fragment and position mapping. */
function bindingOf(editor: Editor) {
  return ySyncPluginKey.getState(editor.state)?.binding;
}

/** Marks the text a suggestion would replace until it is let go. */
export const RewriteTarget = Extension.create({
  name: 'rewriteTarget',
  addProseMirrorPlugins() {
    return [
      new Plugin<Held | null>({
        key,
        state: {
          init: () => null,
          apply(tr, held, _old, state) {
            const meta = tr.getMeta(key) as Held | null | undefined;
            if (meta !== undefined) return meta;
            if (!held || !tr.docChanged) return held;
            const sync = tr.getMeta(ySyncPluginKey) as
              { isChangeOrigin?: boolean } | undefined;
            const binding = ySyncPluginKey.getState(state)?.binding;
            // A change from Yjs (another window, undo) may rebuild whole
            // blocks: find the text again by its Yjs positions.
            if (sync?.isChangeOrigin && held.anchors && binding) {
              const at = (spot: Y.RelativePosition) =>
                relativePositionToAbsolutePosition(
                  binding.doc,
                  binding.type,
                  spot,
                  binding.mapping,
                );
              const from = at(held.anchors.from);
              const to = at(held.anchors.to);
              if (from !== null && to !== null)
                return { ...held, range: { from, to: Math.max(from, to) } };
            }
            const from = tr.mapping.map(held.range.from, 1);
            const to = Math.max(from, tr.mapping.map(held.range.to, -1));
            return { ...held, range: { from, to } };
          },
        },
        props: {
          decorations(state) {
            const held = key.getState(state);
            if (!held || held.range.from >= held.range.to) return null;
            return DecorationSet.create(state.doc, [
              Decoration.inline(held.range.from, held.range.to, {
                class: 'rewrite-target',
              }),
            ]);
          },
        },
      }),
    ];
  },
});

/** Marks `range` as the text a suggestion is for, and follows it. */
export function holdRewriteTarget(editor: Editor, range: TextRange): void {
  const binding = bindingOf(editor);
  const anchors = binding && {
    from: absolutePositionToRelativePosition(
      range.from,
      binding.type,
      binding.mapping,
    ),
    to: absolutePositionToRelativePosition(
      range.to,
      binding.type,
      binding.mapping,
    ),
  };
  editor.view.dispatch(
    editor.state.tr
      .setMeta(key, { range, anchors })
      .setMeta('addToHistory', false),
  );
}

/** Where the held text is now; undefined when none is held. */
export function rewriteTarget(editor: Editor): TextRange | undefined {
  if (editor.isDestroyed) return undefined;
  return key.getState(editor.state)?.range;
}

/** Stops marking and following the held text. */
export function releaseRewriteTarget(editor: Editor): void {
  if (editor.isDestroyed || !key.getState(editor.state)) return;
  editor.view.dispatch(
    editor.state.tr.setMeta(key, null).setMeta('addToHistory', false),
  );
}

/** Whether `range` lies inside one block of text, like part of a line. */
function withinTextblock(editor: Editor, { from, to }: TextRange): boolean {
  const { doc } = editor.state;
  const $from = doc.resolve(from);
  return $from.parent.isTextblock && $from.sameParent(doc.resolve(to));
}

/**
 * The text in `range` as page content (a Yjs update): part of one line
 * goes as a paragraph of its own, so the model sees only the words, and
 * whole blocks keep their kind (headings, lists).
 */
export function selectionContent(editor: Editor, range: TextRange): Uint8Array {
  const { doc, schema } = editor.state;
  let content: Fragment;
  if (withinTextblock(editor, range)) {
    const $from = doc.resolve(range.from);
    const words = $from.parent.content.cut(
      $from.parentOffset,
      $from.parentOffset + (range.to - range.from),
    );
    content = Fragment.from(schema.nodes.paragraph!.create(null, words));
  } else {
    content = doc.slice(range.from, range.to).content;
  }
  const ydoc = prosemirrorToYDoc(
    schema.topNodeType.create(null, content),
    PAGE_CONTENT_FIELD,
  );
  try {
    return Y.encodeStateAsUpdate(ydoc);
  } finally {
    ydoc.destroy();
  }
}

/**
 * Plain text either side of `range`, at most `max` characters each, so the
 * model can make the rewrite fit in. Taken from the nearest blocks.
 */
export function textAround(
  editor: Editor,
  { from, to }: TextRange,
  max: number,
): { before: string; after: string } {
  const { doc } = editor.state;
  const before = doc.textBetween(Math.max(0, from - max * 2), from, '\n', ' ');
  const after = doc.textBetween(
    to,
    Math.min(doc.content.size, to + max * 2),
    '\n',
    ' ',
  );
  return { before: before.slice(-max), after: after.slice(0, max) };
}

/**
 * A suggestion (page content as a Yjs update) as blocks this editor can
 * hold: anything its schema can't is left out, and so are empty lines at
 * either end.
 */
export function suggestionContent(
  editor: Editor,
  update: Uint8Array,
): Fragment {
  const ydoc = new Y.Doc();
  const blocks: PMNode[] = [];
  try {
    Y.applyUpdate(ydoc, update);
    yXmlFragmentToProseMirrorFragment(
      ydoc.getXmlFragment(PAGE_CONTENT_FIELD),
      editor.schema,
    ).forEach((node) => blocks.push(node));
  } finally {
    ydoc.destroy();
  }
  const empty = (node: PMNode | undefined) =>
    node?.isTextblock === true && node.content.size === 0;
  let start = 0;
  let end = blocks.length;
  while (start < end && empty(blocks[start])) start += 1;
  while (end > start && empty(blocks[end - 1])) end -= 1;
  return Fragment.from(blocks.slice(start, end));
}

/** A suggestion drawn as the page would show it, to preview it. */
export function suggestionPreview(editor: Editor, content: Fragment): Node {
  return DOMSerializer.fromSchema(editor.schema).serializeFragment(content);
}

/** Whether `content` is one paragraph of words, which fits inside a line. */
function oneParagraph(content: Fragment): boolean {
  return (
    content.childCount === 1 && content.firstChild?.type.name === 'paragraph'
  );
}

/** Where `content` replaces the held text: what goes from where to where. */
function replacement(
  editor: Editor,
  range: TextRange,
  content: Fragment,
): { from: number; to: number; slice: Slice } {
  const { doc } = editor.state;
  const $from = doc.resolve(range.from);
  const $to = doc.resolve(range.to);
  if (withinTextblock(editor, range)) {
    // In a line, one paragraph is just its words; more join the line's
    // start and end.
    return oneParagraph(content)
      ? { ...range, slice: new Slice(content.firstChild!.content, 0, 0) }
      : { ...range, slice: Slice.maxOpen(content) };
  }
  const inFrom = $from.parent.isTextblock;
  const inTo = $to.parent.isTextblock;
  const wholeBlocks =
    (!inFrom || $from.parentOffset === 0) &&
    (!inTo || $to.parentOffset === $to.parent.content.size);
  // Whole blocks give way to the suggestion's own blocks, kinds and all.
  return wholeBlocks
    ? {
        from: inFrom ? $from.before() : range.from,
        to: inTo ? $to.after() : range.to,
        slice: new Slice(content, 0, 0),
      }
    : { ...range, slice: Slice.maxOpen(content) };
}

/**
 * Puts `content` in place of the held text (`replace`) or after the block
 * it ends in (`below`), as one undo step of the assistant's, and lets the
 * text go. False when nothing is held or the text is gone.
 */
export function takeSuggestion(
  editor: Editor,
  content: Fragment,
  mode: 'replace' | 'below',
): boolean {
  const range = rewriteTarget(editor);
  const doc = bindingOf(editor)?.doc;
  if (!range || content.size === 0) return false;
  if (mode === 'replace' && range.from >= range.to) return false;
  const { state } = editor;
  let tr = state.tr.setMeta(key, null);
  let end: number;
  if (mode === 'replace') {
    const { from, to, slice } = replacement(editor, range, content);
    tr = tr.replaceRange(from, to, slice);
    end = tr.mapping.map(to, 1);
  } else {
    const $to = state.doc.resolve(range.to);
    const at = $to.parent.isTextblock ? $to.after() : range.to;
    tr = tr.replaceRange(at, at, new Slice(content, 0, 0));
    end = tr.mapping.map(at, 1);
  }
  tr.setSelection(TextSelection.near(tr.doc.resolve(end), -1));
  const apply = () => oneUndoStep(editor, () => editor.view.dispatch(tr));
  if (doc) asAssistant(doc, apply);
  else apply();
  return true;
}
