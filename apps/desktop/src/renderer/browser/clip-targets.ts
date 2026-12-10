import type { Page } from '@ariadne/contracts';

/** A page a clip can go to, or a new page to make with the typed title. */
export type ClipTarget =
  { kind: 'page'; id: string; title: string } | { kind: 'new'; title: string };

/** Most pages the clip panel lists at once. */
export const MAX_CLIP_TARGETS = 8;

export const pageName = (title: string) => title.trim() || 'Untitled';

/**
 * The pages a clip can go to for what was typed: the preferred pages first
 * (the last one clipped to, then the one open behind the browser), then
 * the most recently changed. Typed words must all be in the title. When
 * no page has exactly the typed title, making one comes last.
 */
export function clipTargets(
  pages: readonly Page[],
  query: string,
  preferred: readonly (string | undefined)[],
): ClipTarget[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const rank = (page: Page) => {
    const at = preferred.indexOf(page.id);
    return at === -1 ? preferred.length : at;
  };
  const found: ClipTarget[] = pages
    .filter((page) => !page.isTemplate)
    .filter((page) => {
      const title = page.title.toLowerCase();
      return words.every((word) => title.includes(word));
    })
    .sort((a, b) => rank(a) - rank(b) || b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, MAX_CLIP_TARGETS)
    .map((page) => ({
      kind: 'page',
      id: page.id,
      title: pageName(page.title),
    }));
  const title = query.trim().replace(/\s+/g, ' ');
  const exact = pages.some(
    (page) => page.title.trim().toLowerCase() === title.toLowerCase(),
  );
  return title && !exact ? [...found, { kind: 'new', title }] : found;
}

/** What a finished clip says, naming the page it went to. */
export function clippedText(
  what: 'link' | 'selection' | 'article',
  page: string,
  truncated: boolean,
): string {
  const name = `“${pageName(page)}”`;
  if (what === 'link') return `Saved the link to ${name}.`;
  if (!truncated) return `Clipped the ${what} to ${name}.`;
  return `Clipped the start of the ${what} to ${name}. The rest is too long for one clip.`;
}
