import {
  guideText,
  type GuideElement,
  type GuideNode,
  type GuidePage,
} from '../../help/guide.ts';

/** A part of a guide page under one heading, as search finds it. */
export interface GuideSection {
  page: string;
  pageTitle: string;
  /** The section's heading; the page's title for the part before any. */
  heading: string;
  /** The heading's id, left out for the top of the page. */
  anchor?: string;
  text: string;
}

export interface GuideHit {
  section: GuideSection;
  /** A short piece of the section's text around the first word found. */
  snippet: string;
}

/** Each page cut at its second- and third-level headings. */
export function indexGuide(pages: readonly GuidePage[]): GuideSection[] {
  return pages.flatMap((page) => {
    const sections: GuideSection[] = [];
    let current: GuideSection = {
      page: page.path,
      pageTitle: page.title,
      heading: page.title,
      text: '',
    };
    const push = () => {
      current.text = current.text.replace(/\s+/g, ' ').trim();
      sections.push(current);
    };
    for (const block of page.blocks) {
      if (typeof block !== 'string' && isSubheading(block)) {
        push();
        current = {
          page: page.path,
          pageTitle: page.title,
          heading: guideText(block),
          ...(block.id ? { anchor: block.id } : {}),
          text: '',
        };
      } else if (typeof block === 'string' || block.tag !== 'h1') {
        current.text += ` ${blockText(block)}`;
      }
    }
    push();
    return sections;
  });
}

const isSubheading = (block: GuideElement): boolean =>
  block.tag === 'h2' || block.tag === 'h3';

/** Elements whose text reads as its own line, kept apart by spaces. */
const BLOCKS = new Set(['p', 'li', 'tr', 'th', 'td', 'pre', 'h4']);

/** A block's words: inline parts run together, blocks apart. */
function blockText(node: GuideNode): string {
  if (typeof node === 'string') return node;
  if (node.tag === 'img') return ` ${node.alt ?? ''} `;
  const text = node.children.map(blockText).join('');
  return BLOCKS.has(node.tag) ? ` ${text} ` : text;
}

/** At most this many words of a query count; the rest are ignored. */
const MAX_WORDS = 8;
const SNIPPET = 140;

/**
 * The sections that hold every word of `query`, best first: a word in the
 * heading counts most, then in the page's title, then in the text. Words
 * match anywhere, case aside, so "short" finds "shortcuts".
 */
export function searchGuide(
  sections: readonly GuideSection[],
  query: string,
  limit = 12,
): GuideHit[] {
  const words = query
    .toLowerCase()
    .slice(0, 200)
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, MAX_WORDS);
  if (words.length === 0) return [];
  const scored: { hit: GuideHit; score: number; order: number }[] = [];
  sections.forEach((section, order) => {
    const heading = section.heading.toLowerCase();
    const title = section.pageTitle.toLowerCase();
    const text = section.text.toLowerCase();
    let score = 0;
    for (const word of words) {
      const points =
        (heading.includes(word) ? 5 : 0) +
        (title.includes(word) ? 3 : 0) +
        (text.includes(word) ? 1 : 0);
      if (points === 0) return;
      score += points;
    }
    const first = words.find((word) => text.includes(word));
    const at = first === undefined ? 0 : text.indexOf(first);
    scored.push({
      hit: { section, snippet: snippet(section.text, at) },
      score,
      order,
    });
  });
  return scored
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .slice(0, limit)
    .map(({ hit }) => hit);
}

/** About `SNIPPET` characters of `text` around `at`, cut between words. */
function snippet(text: string, at: number): string {
  if (text.length <= SNIPPET) return text;
  let start = Math.max(0, at - SNIPPET / 3);
  let end = Math.min(text.length, start + SNIPPET);
  start = Math.max(0, end - SNIPPET);
  if (start > 0) start = text.indexOf(' ', start) + 1 || start;
  if (end < text.length)
    end = text.lastIndexOf(' ', end) > start ? text.lastIndexOf(' ', end) : end;
  return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`;
}
