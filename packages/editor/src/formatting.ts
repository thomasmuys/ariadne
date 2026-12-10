import type { Editor } from '@tiptap/core';
import { yUndoPluginKey } from '@tiptap/y-tiptap';

/** A mark the selection toolbar turns on and off. */
export interface FormatMark {
  /** The mark's name in the schema. */
  readonly id: 'bold' | 'italic' | 'strike' | 'code' | 'highlight';
  readonly label: string;
  /** Its key, as ProseMirror names it (`Mod-b`). */
  readonly key: string;
}

/** The marks the selection toolbar offers, in order. */
export const FORMAT_MARKS: readonly FormatMark[] = [
  { id: 'bold', label: 'Bold', key: 'Mod-b' },
  { id: 'italic', label: 'Italic', key: 'Mod-i' },
  { id: 'strike', label: 'Strikethrough', key: 'Mod-Shift-s' },
  { id: 'code', label: 'Inline code', key: 'Mod-e' },
  { id: 'highlight', label: 'Highlight', key: 'Mod-Shift-h' },
];

/** The key that adds a link to the selected text. */
export const LINK_KEY = 'Mod-Shift-k';

/** Turns `mark` on or off over the selection. */
export function toggleFormat(editor: Editor, mark: FormatMark['id']): boolean {
  return editor.chain().focus().toggleMark(mark).run();
}

/** What the selected text can become through Turn into, in order. */
export const BLOCK_KINDS = [
  { id: 'text', label: 'Text' },
  { id: 'heading1', label: 'Heading 1' },
  { id: 'heading2', label: 'Heading 2' },
  { id: 'heading3', label: 'Heading 3' },
  { id: 'bulletList', label: 'Bulleted list' },
  { id: 'orderedList', label: 'Numbered list' },
  { id: 'todoList', label: 'To-do list' },
  { id: 'quote', label: 'Quote' },
] as const;

export type BlockKind = (typeof BLOCK_KINDS)[number]['id'];

/** Each list kind and the node that holds it. */
const LIST_NODES = {
  bulletList: 'bulletList',
  orderedList: 'orderedList',
  todoList: 'taskList',
} as const;

const WRAPPERS: Record<string, BlockKind> = {
  bulletList: 'bulletList',
  orderedList: 'orderedList',
  taskList: 'todoList',
  blockquote: 'quote',
};

/**
 * What the block the selection starts in is, as Turn into names it: a
 * heading by its level, a paragraph by the nearest list or quote around it.
 * Undefined for anything Turn into doesn't offer (code, a small heading).
 */
export function blockKind(editor: Editor): BlockKind | undefined {
  const { $from } = editor.state.selection;
  const block = $from.parent;
  if (block.type.name === 'heading') {
    const level = Number(block.attrs.level);
    return level >= 1 && level <= 3
      ? (`heading${level}` as BlockKind)
      : undefined;
  }
  if (block.type.name !== 'paragraph') return undefined;
  for (let depth = $from.depth - 1; depth > 0; depth--) {
    const wrapper = WRAPPERS[$from.node(depth).type.name];
    if (wrapper) return wrapper;
  }
  return 'text';
}

/** Whether the selection is inside a table, whose cells hold only text. */
function inTable(editor: Editor): boolean {
  const { $from } = editor.state.selection;
  for (let depth = $from.depth; depth > 0; depth--) {
    if ($from.node(depth).type.name === 'table') return true;
  }
  return false;
}

/** Whether Turn into can make the selected blocks `kind`. */
export function canTurnInto(editor: Editor, kind: BlockKind): boolean {
  return kind === 'text' || !inTable(editor);
}

/** The item node of the list nearest around the selection, if any. */
function nearestListItem(editor: Editor): 'taskItem' | 'listItem' | undefined {
  const { $from } = editor.state.selection;
  for (let depth = $from.depth; depth > 0; depth--) {
    const name = $from.node(depth).type.name;
    if (name === 'taskItem' || name === 'listItem') return name;
    if (name === 'blockquote') return undefined;
  }
  return undefined;
}

/**
 * Takes the selected blocks out of every list and quote around them, one
 * level at a time, innermost first. Bounded, so a lift that keeps
 * succeeding can't loop.
 */
function unwrap(editor: Editor): void {
  for (let level = 0; level < 32; level++) {
    const item = nearestListItem(editor);
    const lifted = item
      ? editor.commands.liftListItem(item)
      : editor.isActive('blockquote') && editor.commands.lift('blockquote');
    if (!lifted) return;
  }
}

/** Makes the selected blocks plain text or headings, out of lists. */
function setTextblock(editor: Editor, kind: BlockKind): boolean {
  unwrap(editor);
  const chain = editor.chain().focus();
  if (kind === 'text') {
    return editor.isActive('paragraph') || chain.setParagraph().run();
  }
  return chain.setHeading({ level: Number(kind.slice(-1)) as 1 | 2 | 3 }).run();
}

function turn(editor: Editor, kind: BlockKind): boolean {
  switch (kind) {
    case 'text':
    case 'heading1':
    case 'heading2':
    case 'heading3':
      return setTextblock(editor, kind);
    case 'bulletList':
    case 'orderedList':
    case 'todoList': {
      if (editor.isActive(LIST_NODES[kind])) return true;
      // A list item starts with a paragraph, so a heading becomes text.
      if (!editor.isActive('paragraph')) editor.commands.setParagraph();
      const chain = editor.chain().focus();
      if (kind === 'bulletList') return chain.toggleBulletList().run();
      if (kind === 'orderedList') return chain.toggleOrderedList().run();
      return chain.toggleTaskList().run();
    }
    case 'quote':
      return (
        editor.isActive('blockquote') ||
        editor.chain().focus().setBlockquote().run()
      );
  }
}

/**
 * Turns the selected blocks into `kind`, as one step Ctrl+Z takes back
 * whole: from a list or quote to text takes them out of it, and a heading
 * becomes a list item's text.
 */
export function turnInto(editor: Editor, kind: BlockKind): boolean {
  if (!canTurnInto(editor, kind)) return false;
  // The Yjs undo manager merges edits within 500 ms; keep this one apart
  // from the typing before it (docs/lessons.md).
  const undo = yUndoPluginKey.getState(editor.state)?.undoManager;
  undo?.stopCapturing();
  const done = turn(editor, kind);
  undo?.stopCapturing();
  return done;
}

/** Longest address the link field takes. */
const MAX_ADDRESS = 2000;

/** Schemes a link may use; anything else stays text (as in Markdown). */
const SCHEMES = ['http:', 'https:', 'mailto:'];

/** A bare mail address, which becomes a `mailto:` link. */
const MAIL = /^[\w.+-]+@[\w-]+(?:\.[\w-]+)+$/;

/**
 * The link for an address typed in the link field, or undefined when it
 * can't be one: a web address gets `https://` when it has no scheme, a mail
 * address `mailto:`. Other schemes (`javascript:`, `file:`) are refused.
 */
export function linkHref(typed: string): string | undefined {
  const text = typed.trim();
  if (!text || text.length > MAX_ADDRESS || /\s/.test(text)) return undefined;
  if (MAIL.test(text)) return `mailto:${text}`;
  const scheme = /^([a-z][a-z\d+.-]*:)/i.exec(text)?.[1]?.toLowerCase();
  // `example.com:8080` reads like a scheme but is a web address.
  const href =
    scheme && (SCHEMES.includes(scheme) || text.includes('://'))
      ? text
      : `https://${text}`;
  try {
    const url = new URL(href);
    if (!SCHEMES.includes(url.protocol)) return undefined;
    if (url.protocol !== 'mailto:' && !url.hostname.includes('.')) {
      return url.hostname === 'localhost' ? href : undefined;
    }
    return href;
  } catch {
    // Not an address at all, such as `https://`.
    return undefined;
  }
}

/** The address of the link the selection starts in, if any. */
export function selectedLink(editor: Editor): string | undefined {
  if (!editor.isActive('link')) return undefined;
  const href = editor.getAttributes('link').href as unknown;
  return typeof href === 'string' ? href : undefined;
}

/**
 * Makes the selected text a link to `href`. With nothing selected, changes
 * the link the cursor is in; elsewhere a link needs text, so nothing happens.
 */
export function applyLink(editor: Editor, href: string): boolean {
  const { empty } = editor.state.selection;
  if (empty && !editor.isActive('link')) return false;
  const chain = editor.chain().focus();
  return (empty ? chain.extendMarkRange('link') : chain)
    .setLink({ href })
    .run();
}

/** Takes the link off the selected text, or off the link the cursor is in. */
export function removeLink(editor: Editor): boolean {
  return editor.chain().focus().unsetLink().run();
}
