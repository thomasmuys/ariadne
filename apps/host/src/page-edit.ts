import { PAGE_CONTENT_FIELD } from '@ariadne/contracts';
import * as Y from 'yjs';
import type { PageStore } from './pages.ts';

/** An edit the model asked for that cannot be done, in words for the model. */
export class EditError extends Error {}

/**
 * Changes a stored page through a Yjs document and stores only what `edit`
 * changed. `origin` says who made it (see `origins.ts`); left out, every
 * client hears about it, the one that asked included.
 */
export function editPage<T>(
  pages: PageStore,
  id: string,
  edit: (doc: Y.Doc) => T,
  origin?: unknown,
): T {
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, pages.load(id));
    const before = Y.encodeStateVector(doc);
    const result = edit(doc);
    pages.applyUpdate(id, Y.encodeStateAsUpdate(doc, before), origin);
    return result;
  } finally {
    doc.destroy();
  }
}

/**
 * A fresh document with a copy of `state`'s content and none of its history,
 * so a copy does not carry what was deleted from the original.
 */
export function copyContent(state: Uint8Array): Y.Doc {
  const source = new Y.Doc();
  try {
    Y.applyUpdate(source, state);
    const copy = new Y.Doc();
    const blocks = source
      .getXmlFragment(PAGE_CONTENT_FIELD)
      .toArray()
      .map((block) => block.clone() as Y.XmlElement | Y.XmlText);
    copy.getXmlFragment(PAGE_CONTENT_FIELD).insert(0, blocks);
    return copy;
  } finally {
    source.destroy();
  }
}

/** Splits text into paragraphs at line breaks, dropping empty ones. */
function paragraphs(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

/** A paragraph of plain text, ready to insert into a page. */
export function paragraph(text: string): Y.XmlElement {
  const element = new Y.XmlElement('paragraph');
  element.insert(0, [new Y.XmlText(text)]);
  return element;
}

/** Adds text as new paragraphs at the start or end of the page. */
export function addText(
  doc: Y.Doc,
  text: string,
  where: 'start' | 'end',
): number {
  const blocks = paragraphs(text).map(paragraph);
  if (blocks.length === 0) throw new EditError('There is no text to add.');
  const content = doc.getXmlFragment(PAGE_CONTENT_FIELD);
  doc.transact(() => {
    content.insert(where === 'start' ? 0 : content.length, blocks);
  });
  return blocks.length;
}

/** Every text run in the page, in order. */
function textRuns(doc: Y.Doc): Y.XmlText[] {
  const runs: Y.XmlText[] = [];
  const walk = (node: Y.XmlFragment | Y.XmlElement): void => {
    for (const child of node.toArray()) {
      if (child instanceof Y.XmlText) runs.push(child);
      else if (child instanceof Y.XmlElement) walk(child);
    }
  };
  walk(doc.getXmlFragment(PAGE_CONTENT_FIELD));
  return runs;
}

interface Op {
  insert?: unknown;
  attributes?: Record<string, unknown>;
}

/** A run's plain text, and the formatting at a given offset. */
function plain(run: Y.XmlText): {
  text: string;
  formatAt: (i: number) => Record<string, unknown>;
} {
  const ops = run.toDelta() as Op[];
  let text = '';
  const spans: {
    start: number;
    end: number;
    attributes: Record<string, unknown>;
  }[] = [];
  for (const op of ops) {
    // Embeds take one position; U+FFFC keeps offsets right and never
    // matches text the model wrote.
    const piece = typeof op.insert === 'string' ? op.insert : '￼';
    spans.push({
      start: text.length,
      end: text.length + piece.length,
      attributes: op.attributes ?? {},
    });
    text += piece;
  }
  return {
    text,
    formatAt: (i) =>
      spans.find((s) => i >= s.start && i < s.end)?.attributes ?? {},
  };
}

/** Where `find` appears in the page. It must appear exactly once. */
function findOnce(
  doc: Y.Doc,
  find: string,
): { run: Y.XmlText; at: number; format: Record<string, unknown> } {
  let match:
    { run: Y.XmlText; at: number; format: Record<string, unknown> } | undefined;
  for (const run of textRuns(doc)) {
    const { text, formatAt } = plain(run);
    for (
      let at = text.indexOf(find);
      at !== -1;
      at = text.indexOf(find, at + 1)
    ) {
      if (match) {
        throw new EditError(
          'That text appears more than once. Include more of the surrounding words.',
        );
      }
      match = { run, at, format: formatAt(at) };
    }
  }
  if (!match) {
    throw new EditError(
      'That text is not on the page. Copy it exactly, from within one line.',
    );
  }
  return match;
}

/**
 * Formats one exact piece of text inside a paragraph with `attributes`, such
 * as a comment mark. The text must appear exactly once.
 */
export function formatText(
  doc: Y.Doc,
  find: string,
  attributes: Record<string, unknown>,
): void {
  if (!find.trim()) throw new EditError('Say which text to mark.');
  const { run, at } = findOnce(doc, find);
  doc.transact(() => run.format(at, find.length, attributes));
}

/**
 * Replaces one exact piece of text inside a paragraph, keeping the
 * formatting it started with. The text must appear exactly once.
 */
export function replaceText(doc: Y.Doc, find: string, replace: string): void {
  if (!find) throw new EditError('Say which text to replace.');
  const { run, at, format } = findOnce(doc, find);
  // Code blocks keep their lines; elsewhere a line break would split the paragraph.
  const inCode =
    run.parent instanceof Y.XmlElement && run.parent.nodeName === 'codeBlock';
  const replacement = inCode ? replace : replace.replace(/\s*\r?\n\s*/g, ' ');
  doc.transact(() => {
    run.delete(at, find.length);
    if (replacement) run.insert(at, replacement, format);
  });
}
