import type { TextRange } from '@ariadne/contracts';
import * as Y from 'yjs';
import { EditError } from '../page-edit.ts';
import { mentionsIn } from './passages.ts';
import { PAGE_LINK_NODE } from './text-blocks.ts';

/** A piece of a text run's delta: text and its formatting. */
interface DeltaOp {
  insert?: unknown;
  attributes?: Record<string, unknown>;
}

/** What it takes to put a mention back where Link made a chip of it. */
export interface MadeLink {
  /** Where the chip is, as a Yjs relative position: it follows other edits. */
  position: Uint8Array;
  /** The mention's text with its formatting, as it was. */
  text: DeltaOp[];
}

/** The part of `ops` from offset `from` up to `to`. */
function sliceDelta(ops: DeltaOp[], from: number, to: number): DeltaOp[] {
  const sliced: DeltaOp[] = [];
  let at = 0;
  for (const op of ops) {
    const length = typeof op.insert === 'string' ? op.insert.length : 1;
    const start = Math.max(from, at);
    const end = Math.min(to, at + length);
    if (start < end) {
      const insert =
        typeof op.insert === 'string'
          ? op.insert.slice(start - at, end - at)
          : op.insert;
      sliced.push(
        op.attributes ? { insert, attributes: op.attributes } : { insert },
      );
    }
    at += length;
  }
  return sliced;
}

/**
 * Replaces mention `at` (counted as `mentionsIn` counts them) with a chip
 * linking to `page`, keeping the text after it and its formatting.
 */
export function linkMention(
  doc: Y.Doc,
  find: (text: string) => TextRange[],
  at: number,
  page: { id: string; title: string },
): MadeLink {
  const mention = mentionsIn(doc, find)[at];
  if (!mention) {
    throw new EditError('That mention is no longer there. Look again.');
  }
  const { block, range } = mention;
  const holder = block.runs.find(
    ({ run, start }) => range.from >= start && range.to <= start + run.length,
  );
  if (!holder) {
    throw new EditError(
      'That mention is split by formatting and can’t be linked.',
    );
  }
  const { run, start } = holder;
  const from = range.from - start;
  const to = range.to - start;
  const ops = run.toDelta() as DeltaOp[];
  const text = sliceDelta(ops, from, to);
  const tail = sliceDelta(ops, to, run.length);
  const parent = block.element;
  const index = parent.toArray().indexOf(run);
  let chipAt = index + 1;
  doc.transact(() => {
    run.delete(from, run.length - from);
    if (from === 0) {
      parent.delete(index, 1);
      chipAt = index;
    }
    const chip = new Y.XmlElement(PAGE_LINK_NODE);
    chip.setAttribute('pageId', page.id);
    chip.setAttribute('title', page.title);
    const after = tail.length > 0 ? new Y.XmlText() : undefined;
    parent.insert(chipAt, after ? [chip, after] : [chip]);
    after?.applyDelta(tail);
  });
  const position = Y.encodeRelativePosition(
    Y.createRelativePositionFromTypeIndex(parent, chipAt),
  );
  return { position, text };
}

/**
 * Puts the mention's text back in place of the chip `link` made, joining
 * the text on either side. Throws when the chip is no longer there.
 */
export function unlinkMention(
  doc: Y.Doc,
  link: MadeLink,
  pageId: string,
): void {
  const place = Y.createAbsolutePositionFromRelativePosition(
    Y.decodeRelativePosition(link.position),
    doc,
  );
  const parent = place?.type;
  const chip =
    place && parent instanceof Y.XmlElement
      ? parent.get(place.index)
      : undefined;
  if (
    !place ||
    !(parent instanceof Y.XmlElement) ||
    !(chip instanceof Y.XmlElement) ||
    chip.nodeName !== PAGE_LINK_NODE ||
    chip.getAttribute('pageId') !== pageId
  ) {
    throw new EditError(
      'That link was changed since, so there is nothing to undo.',
    );
  }
  const { index } = place;
  const before = index > 0 ? parent.get(index - 1) : undefined;
  const after = index + 1 < parent.length ? parent.get(index + 1) : undefined;
  doc.transact(() => {
    if (before instanceof Y.XmlText) {
      before.applyDelta([{ retain: before.length }, ...link.text]);
      if (after instanceof Y.XmlText) {
        before.applyDelta([
          { retain: before.length },
          ...(after.toDelta() as DeltaOp[]),
        ]);
        parent.delete(index, 2);
      } else {
        parent.delete(index, 1);
      }
    } else if (after instanceof Y.XmlText) {
      after.applyDelta(link.text);
      parent.delete(index, 1);
    } else {
      const text = new Y.XmlText();
      parent.insert(index + 1, [text]);
      text.applyDelta(link.text);
      parent.delete(index, 1);
    }
  });
}
