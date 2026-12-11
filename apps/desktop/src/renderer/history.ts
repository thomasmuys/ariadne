import {
  ARTIFACT_EMBED_NODE,
  FILE_NODE,
  TASKS_BLOCK_NODE,
  WEB_EMBED_NODE,
  tasksBlockFilter,
  tasksBlockHref,
  PAGE_CONTENT_FIELD,
  type PageVersion,
  type PageVersionAuthor,
} from '@ariadne/contracts';
import * as Y from 'yjs';

/** Who made a version, as the history list says it. */
export function authorLabel(author: PageVersionAuthor): string {
  return { user: 'You', ai: 'Assistant', agent: 'Agent' }[author];
}

/** The formats `versionTime` uses, made once per locale. */
interface VersionFormats {
  time: Intl.DateTimeFormat;
  day: Intl.DateTimeFormat;
  dayInYear: Intl.DateTimeFormat;
}

/**
 * Formats by locale (`''` for the system's, which stays as the window
 * started). `toLocaleTimeString` makes a new formatter on every call, about
 * half a millisecond each, every time History opened (#870).
 */
const formats = new Map<string, VersionFormats>();

function formatsFor(locale: string | undefined): VersionFormats {
  const key = locale ?? '';
  let made = formats.get(key);
  if (!made) {
    made = {
      time: new Intl.DateTimeFormat(locale, {
        hour: '2-digit',
        minute: '2-digit',
      }),
      day: new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }),
      dayInYear: new Intl.DateTimeFormat(locale, {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      }),
    };
    formats.set(key, made);
  }
  return made;
}

/** A version's time: "Today 14:02", "Yesterday 09:10" or "3 Dec 14:02". */
export function versionTime(
  iso: string,
  now = new Date(),
  locale?: string,
): string {
  const date = new Date(iso);
  const format = formatsFor(locale);
  const time = format.time.format(date);
  const day = (d: Date) =>
    new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(now) - day(date)) / 86_400_000);
  if (days === 0) return `Today ${time}`;
  if (days === 1) return `Yesterday ${time}`;
  const sameYear = date.getFullYear() === now.getFullYear();
  const dateText = (sameYear ? format.day : format.dayInYear).format(date);
  return `${dateText} ${time}`;
}

/** The line under a version's time in the list. */
export function versionDetail(
  version: PageVersion,
  now = new Date(),
  locale?: string,
): string {
  const who = authorLabel(version.author);
  return version.restoredFrom
    ? `${who}, restored ${versionTime(version.restoredFrom, now, locale)}`
    : who;
}

/** The one line a block with no text of its own stands for, if it is one. */
function embedLine(block: Y.XmlElement): string | undefined {
  const attr = (name: string) => String(block.getAttribute(name) ?? '');
  switch (block.nodeName) {
    case 'image':
      return `[Image${imageAlt(block)}]`;
    case 'videoEmbed':
      return '[Video]';
    case FILE_NODE:
      return `[File: ${attr('name') || 'File'}]`;
    case ARTIFACT_EMBED_NODE:
      return `[Artifact: ${attr('title') || 'Untitled'}]`;
    case TASKS_BLOCK_NODE:
      // The filter is what changes; its link names it in full.
      return `[${tasksBlockHref(tasksBlockFilter(block.getAttributes()))}]`;
    case 'linkCard':
      return `[Link: ${attr('url')}]`;
    case WEB_EMBED_NODE:
      // The address and the height are what change.
      return `[Web page: ${attr('url')}, ${attr('height')} px]`;
    case 'horizontalRule':
      return '―――';
    default:
      return undefined;
  }
}

/**
 * A page's content as lines to compare: one per paragraph, heading, list
 * item or code block, and one for each image, video or link card.
 * Page links read as their page's title, conversation links as theirs
 * when linked.
 */
export function blockLines(
  doc: Y.Doc,
  pageTitle: (id: string) => string | undefined = () => undefined,
): string[] {
  const lines: string[] = [];
  const inline = (node: Y.XmlElement): string =>
    node
      .toArray()
      .map((child) => {
        if (child instanceof Y.XmlText) {
          return (child.toDelta() as { insert?: unknown }[])
            .map((op) => (typeof op.insert === 'string' ? op.insert : ''))
            .join('');
        }
        if (child instanceof Y.XmlElement && child.nodeName === 'pageLink') {
          const id = String(child.getAttribute('pageId') ?? '');
          const title =
            pageTitle(id) ?? String(child.getAttribute('title') ?? '');
          return `↗ ${title || 'Untitled'}`;
        }
        if (
          child instanceof Y.XmlElement &&
          child.nodeName === 'conversationLink'
        ) {
          return `↗ ${String(child.getAttribute('title') ?? '') || 'Untitled'}`;
        }
        return child instanceof Y.XmlElement && child.nodeName === 'hardBreak'
          ? ' '
          : '';
      })
      .join('');
  const walk = (node: Y.XmlFragment | Y.XmlElement): void => {
    for (const child of node.toArray()) {
      if (!(child instanceof Y.XmlElement)) continue;
      const embed = embedLine(child);
      if (embed !== undefined) {
        lines.push(embed);
        continue;
      }
      const hasText = child
        .toArray()
        .some(
          (c) =>
            c instanceof Y.XmlText ||
            (c instanceof Y.XmlElement && c.nodeName === 'pageLink'),
        );
      if (hasText || child.length === 0) {
        const text = inline(child);
        if (text.trim()) lines.push(text);
      } else {
        walk(child);
      }
    }
  };
  walk(doc.getXmlFragment(PAGE_CONTENT_FIELD));
  return lines;
}

function imageAlt(node: Y.XmlElement): string {
  const alt = node.getAttribute('alt');
  return typeof alt === 'string' && alt ? `: ${alt}` : '';
}

export interface DiffLine {
  kind: 'same' | 'removed' | 'added';
  text: string;
}

/** Above this many cells the middle is shown as removed then added. */
const MAX_DIFF_CELLS = 4_000_000;

/**
 * The lines of `before` and `after` in order, each marked as in both, only
 * in `before` (removed) or only in `after` (added).
 */
export function diffLines(before: string[], after: string[]): DiffLine[] {
  let start = 0;
  while (
    start < before.length &&
    start < after.length &&
    before[start] === after[start]
  ) {
    start++;
  }
  let endBefore = before.length;
  let endAfter = after.length;
  while (
    endBefore > start &&
    endAfter > start &&
    before[endBefore - 1] === after[endAfter - 1]
  ) {
    endBefore--;
    endAfter--;
  }
  const head = before
    .slice(0, start)
    .map((text): DiffLine => ({ kind: 'same', text }));
  const tail = before
    .slice(endBefore)
    .map((text): DiffLine => ({ kind: 'same', text }));
  const a = before.slice(start, endBefore);
  const b = after.slice(start, endAfter);
  const removed = (text: string): DiffLine => ({ kind: 'removed', text });
  const added = (text: string): DiffLine => ({ kind: 'added', text });
  if (a.length * b.length > MAX_DIFF_CELLS) {
    return [...head, ...a.map(removed), ...b.map(added), ...tail];
  }
  // Longest common subsequence, from the end, so the walk goes forwards.
  const width = b.length + 1;
  const lcs = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i * width + j] =
        a[i] === b[j]
          ? lcs[(i + 1) * width + j + 1]! + 1
          : Math.max(lcs[(i + 1) * width + j]!, lcs[i * width + j + 1]!);
    }
  }
  const middle: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      middle.push({ kind: 'same', text: a[i]! });
      i++;
      j++;
    } else if (lcs[(i + 1) * width + j]! >= lcs[i * width + j + 1]!) {
      middle.push(removed(a[i++]!));
    } else {
      middle.push(added(b[j++]!));
    }
  }
  while (i < a.length) middle.push(removed(a[i++]!));
  while (j < b.length) middle.push(added(b[j++]!));
  return [...head, ...middle, ...tail];
}

/** A run of unchanged lines folded away, or one line. */
export type ShownLine = DiffLine | { kind: 'folded'; count: number };

/**
 * Folds long runs of unchanged lines, keeping `context` lines next to each
 * change, so the changes stand out on a long page.
 */
export function foldUnchanged(lines: DiffLine[], context = 2): ShownLine[] {
  const shown: ShownLine[] = [];
  let i = 0;
  while (i < lines.length) {
    if (lines[i]!.kind !== 'same') {
      shown.push(lines[i++]!);
      continue;
    }
    let end = i;
    while (end < lines.length && lines[end]!.kind === 'same') end++;
    const keepBefore = i === 0 ? 0 : context;
    const keepAfter = end === lines.length ? 0 : context;
    const run = lines.slice(i, end);
    if (run.length > keepBefore + keepAfter + 1) {
      shown.push(...run.slice(0, keepBefore));
      shown.push({
        kind: 'folded',
        count: run.length - keepBefore - keepAfter,
      });
      shown.push(...run.slice(run.length - keepAfter));
    } else {
      shown.push(...run);
    }
    i = end;
  }
  return shown;
}
