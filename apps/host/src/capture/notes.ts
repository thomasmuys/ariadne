import {
  fileUrl,
  MAX_CAPTURE_LINK_CARDS,
  PAGE_CONTENT_FIELD,
  PageTitle,
  webUrl,
  type CapturedWebPage,
  type LinkPreview,
  type Page,
  type RpcParams,
  type RpcResult,
} from '@ariadne/contracts';
import * as Y from 'yjs';
import { clippedBlocks, linkCard } from '../clips.ts';
import type { WorkspaceDb } from '../db/index.ts';
import { paragraph, editPage } from '../page-edit.ts';
import type { PageStore } from '../pages.ts';
import { RpcError } from '../rpc.ts';
import { inboxPage } from './inbox.ts';

type CaptureNote = RpcParams<'capture.note'>;
type Captured = RpcResult<'capture.note'>;

export interface NoteCaptureOptions {
  db: WorkspaceDb;
  pages: PageStore;
  /** Whether a project with `id` exists. */
  hasProject(id: string): boolean;
  /** Whether `id` is a stored picture a page can show. */
  isPicture(id: string): boolean;
  /** Fetches what a link card shows; never fails for an unreachable page. */
  preview(url: string): Promise<LinkPreview>;
}

/** A line that is only a web address, as typed or pasted. */
const ADDRESS_LINE = /^https?:\/\/\S+$/i;

/** Splits text into lines, dropping empty ones. */
const linesOf = (text: string) =>
  text
    .split(/\r?\n|\u2028|\u2029/)
    .map((line) => line.trim())
    .filter(Boolean);

/** A database row or a new selection page gets a title on one line. */
const captureTitle = (line: string) =>
  line.replace(/\s+/g, ' ').slice(0, PageTitle.maxLength ?? 500);

/** One line of the note: a link card to fetch, or text. */
type Line = { url: string } | { text: string };

/**
 * Adds captured notes to their target. Captures are the user's own edits:
 * every client hears about them, the window that captured included.
 */
export class NoteCapture {
  readonly #options: NoteCaptureOptions;

  constructor(options: NoteCaptureOptions) {
    this.#options = options;
  }

  async add(note: CaptureNote): Promise<Captured> {
    for (const id of note.pictures) {
      if (!this.#options.isPicture(id)) {
        throw new RpcError(
          'bad_request',
          'A picture was not stored. Paste it again.',
        );
      }
    }
    // Fail before fetching anything when the target is gone.
    if (note.target.kind === 'page') this.#page(note.target.pageId);
    if (
      note.target.kind === 'project' &&
      !this.#options.hasProject(note.target.projectId)
    ) {
      throw new RpcError(
        'bad_request',
        'That project is no longer there. Pick another place with # or >.',
      );
    }
    const lines = readLines(note.text);
    const previews = await Promise.all(
      [
        ...lines.flatMap((line) => ('url' in line ? [line.url] : [])),
        ...(note.webPage ? [note.webPage.url] : []),
      ].map((url) => this.#options.preview(url)),
    );
    const blocks = noteBlocks(note, lines, previews);
    const { pages, db } = this.#options;
    return pages.hold(() =>
      db.transaction(() => {
        // Looked up again: the target may have gone while previews loaded.
        const target = this.#target(note);
        if (!target.database) {
          appendBlocks(pages, target.page.id, blocks);
          const { id, title } = target.page;
          return { pageId: id, title, created: target.created };
        }
        // A database gets a row, titled with the first line of text.
        const first = lines[0] && 'text' in lines[0] ? lines[0].text : '';
        const fallback =
          previews[0]?.title ||
          (lines.length === 0 ? note.webPage?.title : '') ||
          previews[0]?.url ||
          'Picture';
        const row = pages.create(
          target.page.id,
          captureTitle(first || fallback),
        );
        appendBlocks(pages, row.id, first ? blocks.slice(1) : blocks);
        return { pageId: row.id, title: row.title, created: true };
      }),
    );
  }

  /** The page a note goes to, made first for a missing Inbox. */
  #target({ target, webPage }: CaptureNote): {
    page: Page;
    created: boolean;
    database: boolean;
  } {
    if (target.kind === 'page') {
      const page = this.#page(target.pageId);
      return { page, created: false, database: page.isDatabase };
    }
    const { pages } = this.#options;
    if (target.kind === 'newPage' && webPage) {
      const title = captureTitle(
        webPage.title.trim() || new URL(webPage.url).hostname,
      );
      return {
        page: pages.create(null, title),
        created: true,
        database: false,
      };
    }
    const projectId = target.kind === 'project' ? target.projectId : null;
    return { ...inboxPage(pages, pages.list(), projectId), database: false };
  }

  #page(id: string): Page {
    const page = this.#options.pages.list().find((each) => each.id === id);
    if (page) return page;
    throw new RpcError(
      'bad_request',
      'That page is no longer there. Pick another place with >.',
    );
  }
}

/** The note's lines; the first few that are only a web address become cards. */
function readLines(text: string): Line[] {
  let cards = 0;
  return linesOf(text).map((line) => {
    const url = ADDRESS_LINE.test(line) ? webUrl(line) : undefined;
    if (!url || cards >= MAX_CAPTURE_LINK_CARDS) return { text: line };
    cards += 1;
    return { url };
  });
}

/**
 * The note's blocks in order: its lines, its pictures, then the web page
 * as a link card and the text selected in it. `previews` hold the cards'
 * pages in that order.
 */
function noteBlocks(
  { pictures, webPage, target }: CaptureNote,
  lines: readonly Line[],
  previews: readonly LinkPreview[],
): Y.XmlElement[] {
  let next = 0;
  const blocks = lines.map((line) =>
    'url' in line ? linkCard(previews[next++]!) : paragraph(line.text),
  );
  for (const id of pictures) {
    const image = new Y.XmlElement('image');
    image.setAttribute('src', fileUrl(id));
    blocks.push(image);
  }
  if (webPage) blocks.push(...webPageBlocks(webPage, previews[next]!));
  // Browser text is literal, even if it looks like Markdown. A single
  // paragraph also bounds the number of blocks for newline-heavy pages.
  if (target.kind === 'newPage') blocks.push(paragraph(target.selection));
  return blocks;
}

function webPageBlocks(
  { title, selection }: CapturedWebPage,
  preview: LinkPreview,
): Y.XmlElement[] {
  const card = linkCard(preview, title);
  return selection.trim() ? [card, ...clippedBlocks(selection)] : [card];
}

function appendBlocks(
  pages: PageStore,
  id: string,
  blocks: readonly Y.XmlElement[],
): void {
  if (blocks.length === 0) return;
  editPage(pages, id, (doc) => {
    const content = doc.getXmlFragment(PAGE_CONTENT_FIELD);
    content.insert(content.length, [...blocks]);
  });
}
