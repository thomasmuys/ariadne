import type { CaptureTarget, Page } from '@ariadne/contracts';
import { clipTargets, pageName } from '../browser/clip-targets.ts';

/**
 * A place picked for notes other than the Inbox: a page (`>`), or a
 * project's Inbox (`#Name`). Its name is kept to show it without a lookup.
 */
export type ChosenTarget =
  | { kind: 'page'; id: string; name: string }
  | { kind: 'project'; id: string; name: string };

/**
 * Where the last note went, offered first next time. App windows and quick
 * capture share this storage.
 */
export const TARGET_KEY = 'ariadne:capture-target';

/** Longest name kept for a remembered target. */
const MAX_NAME = 500;

/** The target remembered in `storage`, if it holds a sound one. */
export function rememberedTarget(
  storage: Pick<Storage, 'getItem'>,
): ChosenTarget | undefined {
  let value: unknown;
  try {
    value = JSON.parse(storage.getItem(TARGET_KEY) ?? 'null');
  } catch {
    // Written by hand or by an older build: start from the Inbox.
    return undefined;
  }
  if (typeof value !== 'object' || value === null) return undefined;
  const { kind, id, name } = value as Record<string, unknown>;
  if (kind !== 'page' && kind !== 'project') return undefined;
  if (typeof id !== 'string' || typeof name !== 'string') return undefined;
  return { kind, id, name: name.slice(0, MAX_NAME) };
}

/** Remembers where a note went; the Inbox (undefined) forgets the place. */
export function rememberTarget(
  storage: Pick<Storage, 'setItem' | 'removeItem'>,
  target: ChosenTarget | undefined,
): void {
  if (target) storage.setItem(TARGET_KEY, JSON.stringify(target));
  else storage.removeItem(TARGET_KEY);
}

/** The host's name for a target; the Inbox when none is chosen. */
export function captureTarget(target: ChosenTarget | undefined): CaptureTarget {
  if (!target) return { kind: 'inbox' };
  return target.kind === 'page'
    ? { kind: 'page', pageId: target.id }
    : { kind: 'project', projectId: target.id };
}

/** Where a note goes, in words: "Inbox", "“Plan”", "Cave Game's Inbox". */
export function targetText(target: ChosenTarget | undefined): string {
  if (!target) return 'Inbox';
  return target.kind === 'page'
    ? `“${pageName(target.name)}”`
    : `${target.name}’s Inbox`;
}

/** A page `>` can pick, and where it sits, to tell pages of one title apart. */
export interface PageChoice {
  id: string;
  title: string;
  where?: string;
}

/**
 * The pages `>` offers for what was typed after it: every word must be in
 * the title; `preferred` pages first, then the most recently changed.
 */
export function pageChoices(
  pages: readonly Page[],
  query: string,
  preferred: readonly (string | undefined)[],
  projectName: (id: string) => string | undefined = () => undefined,
): PageChoice[] {
  const byId = new Map(pages.map((page) => [page.id, page]));
  return clipTargets(pages, query, preferred).flatMap((target) => {
    if (target.kind !== 'page') return [];
    const page = byId.get(target.id);
    const parent = page?.parentId ? byId.get(page.parentId) : undefined;
    const where = parent
      ? pageName(parent.title)
      : page?.projectId
        ? projectName(page.projectId)
        : undefined;
    return [
      { id: target.id, title: target.title, ...(where ? { where } : {}) },
    ];
  });
}

/**
 * Where `>` starts the words that pick a page, when the caret is in them:
 * a `>` at the start or after a space, right before a word (so `5 > 3`
 * stays text), up to the caret, with no `>` in between. The text is
 * untrusted, so this only looks back from the caret.
 */
export function pickWords(
  text: string,
  caret: number,
): { start: number; query: string } | undefined {
  if (caret <= 0) return undefined;
  const start = text.lastIndexOf('>', caret - 1);
  if (start === -1) return undefined;
  if (start > 0 && !/\s/.test(text[start - 1]!)) return undefined;
  const query = text.slice(start + 1, caret);
  if (/^\s/.test(query)) return undefined;
  // A finished thought ("a > b. Then"), not a page name being typed.
  if (query.length > 100 || /[\n.!?]\s/.test(query)) return undefined;
  return { start, query };
}

/** The text without the `>` words from `start` to `caret`, and where the caret goes. */
export function withoutPickWords(
  text: string,
  start: number,
  caret: number,
): { text: string; caret: number } {
  const before = text.slice(0, start).trimEnd();
  const after = text.slice(caret).trimStart();
  const gap = before && after ? ' ' : '';
  return { text: before + gap + after, caret: before.length + gap.length };
}
