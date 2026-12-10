import { closesFence, DETAILS_OPEN, FENCE } from './syntax.ts';

/* Toggles, written as HTML `<details>` with a `<summary>`. */

/**
 * The start of a toggle: `<details>` alone, or followed by
 * `<summary>…</summary>` and maybe the content. Anything else after the tag
 * means it is text that mentions one.
 */
function toggleOpening(
  line: string,
): { summary: string; after: string } | undefined {
  const open = DETAILS_OPEN.exec(line);
  if (!open) return undefined;
  const after = line.slice(open[0].length).trim();
  if (!after) return { summary: '', after };
  return leadingSummary(after);
}

/** A `<summary>…</summary>` that starts `text`, and the text after it. */
function leadingSummary(
  text: string,
): { summary: string; after: string } | undefined {
  if (!text.toLowerCase().startsWith('<summary>')) return undefined;
  const end = summaryEnd(text);
  if (end === -1) return undefined;
  return {
    summary: text.slice('<summary>'.length, end).trim(),
    after: text.slice(end + '</summary>'.length).trim(),
  };
}

/** Where the first `</summary>` that is not escaped starts, or -1. */
function summaryEnd(text: string): number {
  const lower = text.toLowerCase();
  let at = lower.indexOf('</summary>');
  while (at > 0 && lower[at - 1] === '\\') {
    at = lower.indexOf('</summary>', at + 1);
  }
  return at;
}

/** The text before a `</details>` that ends `line`, if it ends with one. */
function toggleClosing(line: string): string | undefined {
  const trimmed = line.trimEnd();
  if (!trimmed.toLowerCase().endsWith('</details>')) return undefined;
  const before = trimmed.slice(0, -'</details>'.length);
  // An escaped tag is text.
  return before.endsWith('\\') ? undefined : before.trim();
}

/**
 * Pairs each toggle's opening line with its closing line, in one pass, so
 * many unclosed toggles cost no more than closed ones. Code blocks are
 * skipped, as the parser skips them.
 */
export function matchToggles(lines: string[]): Map<number, number> {
  const pairs = new Map<number, number>();
  const open: number[] = [];
  let fence: string | undefined;
  lines.forEach((line, index) => {
    if (fence) {
      if (closesFence(fence, line)) fence = undefined;
      return;
    }
    const marker = FENCE.exec(line)?.[1];
    if (marker) {
      fence = marker;
      return;
    }
    const opening = toggleOpening(line);
    if (opening) {
      if (toggleClosing(opening.after) !== undefined) pairs.set(index, index);
      else open.push(index);
      return;
    }
    if (open.length > 0 && toggleClosing(line) !== undefined) {
      pairs.set(open.pop()!, index);
    }
  });
  return pairs;
}

/**
 * The summary and the content lines of the toggle from line `start` to its
 * closing line `end`, as `matchToggles` paired them.
 */
export function toggleParts(
  lines: string[],
  start: number,
  end: number,
): { summary: string; inner: string[] } {
  let { summary, after } = toggleOpening(lines[start]!)!;
  // The summary may follow on the next line, as GitHub writes it.
  let from = start + 1;
  if (from < end && !summary && !after) {
    const next = leadingSummary(lines[from]!.trim());
    if (next) {
      ({ summary, after } = next);
      from++;
    }
  }
  if (start === end) return { summary, inner: [toggleClosing(after) ?? ''] };
  const inner = after ? [after] : [];
  inner.push(...lines.slice(from, end));
  const before = toggleClosing(lines[end]!);
  if (before) inner.push(before);
  return { summary, inner };
}
