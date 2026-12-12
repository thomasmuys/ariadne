import {
  MAX_PART_CHARS,
  MAX_PASSAGE_PARTS,
  MAX_PASSAGES_PER_PAGE,
  PASSAGE_SIDE_CHARS,
  type Passage,
  type PassagePart,
  type TextRange,
} from '@ariadne/contracts';
import type * as Y from 'yjs';
import { textBlocks, type TextBlock } from './text-blocks.ts';

const SENTENCE_END = new Set(['.', '!', '?']);
const isSpace = (char: string | undefined) =>
  char !== undefined && /\s/.test(char);

/** Whether `text` ends a sentence, spaces aside. */
const endsSentence = (text: string) =>
  SENTENCE_END.has(text.trimEnd().at(-1) ?? '');

/**
 * Where the sentence holding `at` starts, or failing that a word start at
 * most `PASSAGE_SIDE_CHARS` before it.
 */
function sentenceStart(text: string, at: number): number {
  const limit = Math.max(0, at - PASSAGE_SIDE_CHARS);
  for (let i = at - 1; i > limit; i--) {
    if (isSpace(text[i]) && SENTENCE_END.has(text[i - 1] ?? '')) return i + 1;
  }
  if (limit === 0) return 0;
  const space = text.indexOf(' ', limit);
  return space === -1 || space >= at ? limit : space + 1;
}

/** Where the sentence holding `at` ends, or a word end soon after it. */
function sentenceEnd(text: string, at: number): number {
  const limit = Math.min(text.length, at + PASSAGE_SIDE_CHARS);
  for (let i = at; i < limit; i++) {
    if (
      SENTENCE_END.has(text[i] ?? '') &&
      (i + 1 >= text.length || isSpace(text[i + 1]))
    )
      return i + 1;
  }
  if (limit === text.length) return limit;
  const space = text.lastIndexOf(' ', limit);
  return space <= at ? limit : space;
}

/** The parts of `block` from `start` to `end`, with `matches` marked. */
function partsOf(
  block: TextBlock,
  start: number,
  end: number,
  matches: readonly TextRange[],
): PassagePart[] {
  const parts: PassagePart[] = [];
  const marked = (at: number) =>
    matches.find((range) => at >= range.from && at < range.to);
  let at = start;
  while (at < end) {
    const item = block.items.get(at);
    const range = marked(at);
    if (item) {
      parts.push({
        text: item.text,
        ...(item.pageId ? { pageId: item.pageId } : {}),
        ...(range ? { match: true as const } : {}),
      });
      at += 1;
      continue;
    }
    // Plain text up to the next item, match edge or the end.
    let next = range ? Math.min(range.to, end) : end;
    for (let i = at + 1; i < next; i++) {
      if (block.items.has(i) || (!range && marked(i))) {
        next = i;
        break;
      }
    }
    parts.push({
      text: block.text.slice(at, next),
      ...(range ? { match: true as const } : {}),
    });
    at = next;
  }
  // A title matched across a long run of spaces is still one short part.
  return trimmed(parts).map((part) =>
    part.text.length > MAX_PART_CHARS
      ? { ...part, text: part.text.slice(0, MAX_PART_CHARS) }
      : part,
  );
}

/** Drops spaces at a passage's two ends. */
function trimmed(parts: PassagePart[]): PassagePart[] {
  const first = parts[0];
  if (first && !first.pageId && !first.match)
    parts[0] = { ...first, text: first.text.trimStart() };
  const last = parts.at(-1);
  if (last && !last.pageId && !last.match)
    parts[parts.length - 1] = { ...last, text: last.text.trimEnd() };
  return parts.filter((part) => part.text !== '' || part.pageId);
}

/**
 * The passages of one block around `matches` (in order), numbered from
 * `firstAt`: matches in the same stretch of text share a passage.
 */
function blockPassages(
  block: TextBlock,
  matches: readonly TextRange[],
  firstAt: number,
): Passage[] {
  const passages: Passage[] = [];
  let group:
    { start: number; end: number; ranges: TextRange[]; at: number } | undefined;
  const close = () => {
    if (!group) return;
    const { start, end } = group;
    const parts = partsOf(block, start, end, group.ranges);
    passages.push({
      // A sentence dense with chips stops at what a passage may hold.
      parts: parts.slice(0, MAX_PASSAGE_PARTS),
      at: group.at,
      // Whole sentences need no mark that text was left out.
      cutBefore: start > 0 && !endsSentence(block.text.slice(0, start)),
      cutAfter:
        parts.length > MAX_PASSAGE_PARTS ||
        (end < block.text.length && !endsSentence(block.text.slice(0, end))),
    });
  };
  matches.forEach((range, index) => {
    if (group && range.from < group.end) {
      group.ranges.push(range);
      group.end = Math.max(group.end, sentenceEnd(block.text, range.to));
      return;
    }
    close();
    group = {
      start: sentenceStart(block.text, range.from),
      end: sentenceEnd(block.text, range.to),
      ranges: [range],
      at: firstAt + index,
    };
  });
  close();
  return passages;
}

/**
 * The passages around each page link in `doc`, by the page they link to.
 * A page's links are counted in page order, so `at` finds the link again.
 */
export function linkPassages(doc: Y.Doc): Map<string, Passage[]> {
  const byTarget = new Map<string, Passage[]>();
  const counted = new Map<string, number>();
  for (const block of textBlocks(doc)) {
    const ranges = new Map<string, TextRange[]>();
    for (const [offset, item] of block.items) {
      if (!item.pageId) continue;
      const list = ranges.get(item.pageId) ?? [];
      list.push({ from: offset, to: offset + 1 });
      ranges.set(item.pageId, list);
    }
    for (const [target, matches] of ranges) {
      const sorted = matches.sort((a, b) => a.from - b.from);
      const before = counted.get(target) ?? 0;
      counted.set(target, before + sorted.length);
      const list = byTarget.get(target) ?? [];
      if (list.length < MAX_PASSAGES_PER_PAGE) {
        list.push(...blockPassages(block, sorted, before));
        byTarget.set(target, list.slice(0, MAX_PASSAGES_PER_PAGE));
      }
    }
  }
  return byTarget;
}

/** Where a page names a title in its text (code blocks aside), in order. */
export interface Mention {
  block: TextBlock;
  range: TextRange;
}

/** Every mention `find` sees in `doc`, in page order. */
export function mentionsIn(
  doc: Y.Doc,
  find: (text: string) => TextRange[],
): Mention[] {
  return textBlocks(doc).flatMap((block) =>
    block.code ? [] : find(block.text).map((range) => ({ block, range })),
  );
}

/** The passages around the mentions `find` sees in `doc`. */
export function mentionPassages(
  doc: Y.Doc,
  find: (text: string) => TextRange[],
): Passage[] {
  const passages: Passage[] = [];
  let at = 0;
  for (const block of textBlocks(doc)) {
    if (block.code) continue;
    const ranges = find(block.text);
    if (ranges.length === 0) continue;
    passages.push(...blockPassages(block, ranges, at));
    at += ranges.length;
    if (passages.length >= MAX_PASSAGES_PER_PAGE) break;
  }
  return passages.slice(0, MAX_PASSAGES_PER_PAGE);
}
