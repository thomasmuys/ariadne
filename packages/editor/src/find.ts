import { Extension, type Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import {
  Plugin,
  PluginKey,
  TextSelection,
  type EditorState,
  type Transaction,
} from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { yUndoPluginKey } from '@tiptap/y-tiptap';

/** The longest text a find takes; longer text is cut. */
export const MAX_FIND_LENGTH = 500;

/**
 * The most matches a find marks. A one-letter find in a huge page stops
 * here instead of drawing tens of thousands of highlights on every keystroke.
 */
export const MAX_FIND_MATCHES = 5000;

/** Room kept at the window's top (the find bar) and bottom when revealing. */
const REVEAL_MARGIN = 100;

/** Where one match sits in the document. */
export interface FindMatch {
  readonly from: number;
  readonly to: number;
}

/** What the find bar shows about the find in an editor. */
export interface FindStatus {
  readonly query: string;
  readonly matches: number;
  /** The current match, counted from 0; -1 when there is none. */
  readonly active: number;
}

interface FindState extends FindStatus {
  readonly ranges: readonly FindMatch[];
  readonly decorations: DecorationSet;
}

type FindMeta = { query: string } | { active: number };

const findKey = new PluginKey<FindState>('find');

/** Stands for an inline node that is not text (a chip, a line break). */
const OBJECT = '￼';

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Every place `query` appears in `doc`, ignoring case, in document order. A
 * match stays inside one block, and never takes in a chip or other object.
 */
export function findMatches(doc: PMNode, query: string): FindMatch[] {
  const text = query.slice(0, MAX_FIND_LENGTH);
  if (!text) return [];
  const pattern = new RegExp(escapeRegExp(text), 'giu');
  const found: FindMatch[] = [];
  doc.descendants((node, pos) => {
    if (found.length >= MAX_FIND_MATCHES) return false;
    if (!node.isTextblock) return true;
    // One character per position, so an index in it is an offset in the block.
    let content = '';
    node.forEach((child) => {
      content += child.isText
        ? (child.text ?? '')
        : OBJECT.repeat(child.nodeSize);
    });
    const start = pos + 1;
    for (const match of content.matchAll(pattern)) {
      if (found.length >= MAX_FIND_MATCHES) break;
      found.push({
        from: start + match.index,
        to: start + match.index + match[0].length,
      });
    }
    return false;
  });
  return found;
}

/** The first match that starts at or after `pos`, going round to the first. */
function firstFrom(ranges: readonly FindMatch[], pos: number): number {
  if (ranges.length === 0) return -1;
  const index = ranges.findIndex((range) => range.from >= pos);
  return index === -1 ? 0 : index;
}

function decorate(
  doc: PMNode,
  ranges: readonly FindMatch[],
  active: number,
): DecorationSet {
  if (ranges.length === 0) return DecorationSet.empty;
  return DecorationSet.create(
    doc,
    ranges.map((range, index) =>
      Decoration.inline(range.from, range.to, {
        class: index === active ? 'find-match find-match-active' : 'find-match',
      }),
    ),
  );
}

function stateFor(
  doc: PMNode,
  query: string,
  ranges: readonly FindMatch[],
  active: number,
): FindState {
  return {
    query,
    ranges,
    matches: ranges.length,
    active,
    decorations: decorate(doc, ranges, active),
  };
}

const EMPTY: FindState = {
  query: '',
  ranges: [],
  matches: 0,
  active: -1,
  decorations: DecorationSet.empty,
};

function nextState(
  tr: Transaction,
  old: FindState,
  state: EditorState,
): FindState {
  const meta = tr.getMeta(findKey) as FindMeta | undefined;
  if (meta && 'query' in meta) {
    const ranges = findMatches(tr.doc, meta.query);
    return stateFor(
      tr.doc,
      meta.query,
      ranges,
      firstFrom(ranges, state.selection.from),
    );
  }
  if (meta) return stateFor(tr.doc, old.query, old.ranges, meta.active);
  if (!tr.docChanged || !old.query) return old;
  // The text changed (here or in another window): find again, and keep the
  // current match where it was.
  const ranges = findMatches(tr.doc, old.query);
  // Matches that appear where there were none start from the cursor.
  const was = old.ranges[old.active];
  const from = was ? tr.mapping.map(was.from, -1) : state.selection.from;
  const active = firstFrom(ranges, from);
  return stateFor(tr.doc, old.query, ranges, active);
}

/**
 * Find and replace in the editor: the matches of a find are drawn as
 * decorations (`find-match`, the current one also `find-match-active`), so
 * finding never changes the document.
 */
export const FindReplace = Extension.create({
  name: 'findReplace',
  addProseMirrorPlugins() {
    return [
      new Plugin<FindState>({
        key: findKey,
        state: {
          init: () => EMPTY,
          apply: (tr, old, _before, after) => nextState(tr, old, after),
        },
        props: {
          decorations: (state) => findKey.getState(state)?.decorations,
        },
      }),
    ];
  },
});

function stateOf(editor: Editor): FindState {
  return findKey.getState(editor.state) ?? EMPTY;
}

/** Where the current match is, if there is one. */
function currentMatch(editor: Editor): FindMatch | undefined {
  const { ranges, active } = stateOf(editor);
  return ranges[active];
}

/** The find in `editor`: its text, how many matches and which is current. */
export function findStatus(editor: Editor): FindStatus {
  const { query, matches, active } = stateOf(editor);
  return { query, matches, active };
}

/**
 * Brings the current match into view when it is out of it, or under the
 * find bar near the top, without moving the cursor or the page otherwise.
 */
function revealActive(editor: Editor): void {
  if (!currentMatch(editor) || editor.isDestroyed) return;
  const mark = editor.view.dom.querySelector('.find-match-active');
  if (!mark) return;
  const { top, bottom } = mark.getBoundingClientRect();
  const hidden =
    top < REVEAL_MARGIN || bottom > window.innerHeight - REVEAL_MARGIN;
  if (hidden) mark.scrollIntoView({ block: 'center', inline: 'nearest' });
}

/**
 * Finds `query` in `editor` (an empty one ends the find), with the first
 * match from the cursor on as the current one.
 */
export function setFindQuery(editor: Editor, query: string): void {
  if (editor.isDestroyed) return;
  const meta: FindMeta = { query: query.slice(0, MAX_FIND_LENGTH) };
  editor.view.dispatch(editor.state.tr.setMeta(findKey, meta));
  revealActive(editor);
}

/** Makes the next (or previous) match the current one, going round. */
export function findStep(editor: Editor, forward: boolean): void {
  const { matches, active } = stateOf(editor);
  if (matches === 0 || editor.isDestroyed) return;
  const meta: FindMeta = {
    active: (active + (forward ? 1 : matches - 1)) % matches,
  };
  editor.view.dispatch(editor.state.tr.setMeta(findKey, meta));
  revealActive(editor);
}

/** Selects the current match, for when the find ends and the text gets focus. */
export function selectFindMatch(editor: Editor): void {
  const range = currentMatch(editor);
  if (!range || editor.isDestroyed) return;
  const { tr } = editor.state;
  editor.view.dispatch(
    tr.setSelection(TextSelection.create(tr.doc, range.from, range.to)),
  );
}

/** Runs `change` as one step of its own for undo. */
function oneUndoStep(editor: Editor, change: () => void): void {
  const undo = yUndoPluginKey.getState(editor.state)?.undoManager;
  undo?.stopCapturing();
  change();
  undo?.stopCapturing();
}

/**
 * Replaces the current match with `text`, and makes the next match after
 * it the current one. Returns whether anything changed.
 */
export function replaceMatch(editor: Editor, text: string): boolean {
  const range = currentMatch(editor);
  if (!range || !editor.isEditable || editor.isDestroyed) return false;
  oneUndoStep(editor, () => {
    editor.view.dispatch(
      editor.state.tr.insertText(text, range.from, range.to),
    );
  });
  // Not inside the new text, even when it holds what is being found.
  const after = range.from + text.length;
  const meta: FindMeta = { active: firstFrom(stateOf(editor).ranges, after) };
  editor.view.dispatch(editor.state.tr.setMeta(findKey, meta));
  revealActive(editor);
  return true;
}

/**
 * Replaces every match with `text`, as one step undo takes back. Returns how
 * many were replaced.
 */
export function replaceAllMatches(editor: Editor, text: string): number {
  const { ranges } = stateOf(editor);
  if (ranges.length === 0 || !editor.isEditable || editor.isDestroyed) {
    return 0;
  }
  const { tr } = editor.state;
  // From the end, so the places of the matches before stay right.
  for (const range of [...ranges].reverse()) {
    tr.insertText(text, range.from, range.to);
  }
  oneUndoStep(editor, () => editor.view.dispatch(tr));
  return ranges.length;
}
