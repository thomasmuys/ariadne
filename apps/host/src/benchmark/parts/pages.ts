import { fileUrl, PAGE_CONTENT_FIELD } from '@ariadne/contracts';
import * as Y from 'yjs';
import type { FileStore } from '../../files/store.ts';
import { pageLinkMarkdown } from '../../markdown/chips.ts';
import { fromMarkdown } from '../../markdown/parse.ts';
import { editPage } from '../../page-edit.ts';
import type { PageStore } from '../../pages.ts';
import { SEEDED, type WorkspaceSizes } from '../sizes.ts';
import { documentFor, pngFor } from './bytes.ts';
import { wordAt } from './words.ts';

export interface SeededPages {
  longPageId: string;
  /** Titles of a few pages in the tree that stay out of the trash. */
  sampleTitles: string[];
}

interface PagesInput {
  pages: PageStore;
  files: FileStore;
  sizes: WorkspaceSizes;
  /** Projects the top-level pages are spread over. */
  projectIds: readonly string[];
}

/** Children each page gets before the next one takes them. */
const FANOUT = 5;
/** Most blocks one `fromMarkdown` call makes. */
const MARKDOWN_CHUNK = 1_000;

/** Appends blocks to the end of a page, as one edit. */
function append(pages: PageStore, id: string, blocks: Y.XmlElement[]): void {
  editPage(pages, id, (doc) => {
    const content = doc.getXmlFragment(PAGE_CONTENT_FIELD);
    content.insert(content.length, blocks);
  });
}

function paragraphs(count: number, words: (at: number) => string): string {
  return Array.from(
    { length: count },
    (_, at) =>
      `Paragraph ${at + 1} on ${words(at)}, with notes on ${words(at + 7)} and what to try next.`,
  ).join('\n\n');
}

function image(id: string, alt: string): Y.XmlElement {
  const element = new Y.XmlElement('image');
  element.setAttribute('src', fileUrl(id));
  element.setAttribute('alt', alt);
  return element;
}

/**
 * The page tree: `pages` pages under the projects' top-level pages, each
 * parent taking `FANOUT` children in turn, never deeper than `pageDepth`.
 */
function makeTree(
  input: PagesInput,
  count: number,
): { id: string; title: string }[] {
  const { pages, sizes, projectIds } = input;
  if (sizes.pageDepth < 2) throw new Error('Pages must nest at least 2 deep');
  const roots = Math.min(count, Math.max(1, projectIds.length * 2));
  const made: { id: string; title: string; depth: number }[] = [];
  for (let at = 0; at < roots; at++) {
    const page = pages.create(
      null,
      `${wordAt(at)} notes ${at + 1}`,
      undefined,
      projectIds[at % Math.max(1, projectIds.length)] ?? null,
    );
    made.push({ id: page.id, title: page.title, depth: 1 });
  }
  let parent = 0;
  while (made.length < count) {
    const above = made[Math.floor(parent / FANOUT)];
    parent++;
    if (!above || above.depth >= sizes.pageDepth) {
      // Deepest level reached: start again from the top-level pages.
      parent = 0;
      continue;
    }
    const at = made.length;
    const page = pages.create(above.id, `${wordAt(at)} room ${at}`);
    made.push({ id: page.id, title: page.title, depth: above.depth + 1 });
  }
  return made;
}

/** A few paragraphs in every page, and `pageLinks` links between them. */
function writeText(input: PagesInput, ids: readonly string[]): void {
  ids.forEach((id, at) => {
    const linkTo = ids[(at * 7 + 13) % ids.length];
    const link =
      at < input.sizes.pageLinks && linkTo
        ? `\n\nSee also ${pageLinkMarkdown(linkTo, `${wordAt(at * 7 + 13)} room`)}.`
        : '';
    append(
      input.pages,
      id,
      fromMarkdown(`${paragraphs(3, (n) => wordAt(at + n))}${link}`),
    );
  });
}

function writeLongPage(input: PagesInput, id: string): void {
  const { longPageParagraphs } = input.sizes;
  for (let at = 0; at < longPageParagraphs; at += MARKDOWN_CHUNK) {
    const count = Math.min(MARKDOWN_CHUNK, longPageParagraphs - at);
    append(
      input.pages,
      id,
      fromMarkdown(paragraphs(count, (n) => wordAt(at + n))),
    );
  }
}

/** `images` images, `imagesPerPage` to a page, the special page first. */
function addImages(input: PagesInput, holders: readonly string[]): void {
  const { sizes, files } = input;
  for (let at = 0; at < sizes.images; at += sizes.imagesPerPage) {
    const holder = holders[(at / sizes.imagesPerPage) % holders.length];
    if (!holder) return;
    const count = Math.min(sizes.imagesPerPage, sizes.images - at);
    const blocks = Array.from({ length: count }, (_, n) => {
      const id = files.put('image/png', pngFor(at + n));
      return image(id, `Sketch ${at + n + 1}`);
    });
    append(input.pages, holder, [
      ...fromMarkdown(`Images ${at + 1} to ${at + count}, then text below.`),
      ...blocks,
    ]);
  }
}

/** `files` documents, ten to a page; the first `largeFiles` are large. */
function addFiles(input: PagesInput, holders: readonly string[]): void {
  const { sizes, files } = input;
  const perPage = 10;
  for (let at = 0; at < sizes.files; at += perPage) {
    const holder = holders[(at / perPage) % holders.length];
    if (!holder) return;
    const count = Math.min(perPage, sizes.files - at);
    const lines = Array.from({ length: count }, (_, n) => {
      const index = at + n;
      const bytes = index < sizes.largeFiles ? sizes.largeFileBytes : 4_096;
      const stored = files.store(documentFor(index, bytes));
      return `[Spec ${index + 1}.pdf](${fileUrl(stored.id)})`;
    });
    append(
      input.pages,
      holder,
      fromMarkdown(lines.join('\n\n'), { files: (id) => files.info(id) }),
    );
  }
}

/**
 * Pages for a large workspace: the long page and the images page at the
 * top, then the tree with text, links, images and files, and some pages
 * in the trash.
 */
export function seedPages(input: PagesInput): SeededPages {
  const { pages, sizes } = input;
  const longPage = pages.create(null, SEEDED.longPage);
  const imagesPage = pages.create(null, SEEDED.imagesPage);
  const made = makeTree(input, Math.max(0, sizes.pages - 2));
  const tree = made.map(({ id }) => id);
  writeText(input, tree);
  writeLongPage(input, longPage.id);
  // Spread over the tree, every 7th page, so they sit at every depth.
  const holders = tree.filter((_, at) => at % 7 === 3);
  addImages(input, [imagesPage.id, ...holders]);
  addFiles(input, holders.slice().reverse());
  // The last pages made are leaves at the deepest levels.
  const trashed = tree.slice(tree.length - sizes.trashedPages);
  for (const id of trashed) pages.delete(id);
  return {
    longPageId: longPage.id,
    // Spread over the first nine tenths: the trash takes the last pages.
    sampleTitles: [0.1, 0.3, 0.5, 0.7, 0.9].flatMap((share) => {
      const page = made[Math.floor(made.length * share * 0.9)];
      return page ? [page.title] : [];
    }),
  };
}
