import {
  fileUrl,
  PAGE_CONTENT_FIELD,
  type LinkPreview,
  type RpcMethodName,
} from '@ariadne/contracts';
import * as Y from 'yjs';
import { fromMarkdown, MarkdownError } from './markdown/parse.ts';
import { editPage } from './page-edit.ts';
import type { HostContext, HostFeature } from './host-feature.ts';
import type { PageStore } from './pages.ts';
import { RpcError } from './rpc.ts';

/** A web page something was clipped from. */
export interface ClipSource {
  url: string;
  /** The title the tab showed; the web page chooses it, so it is untrusted. */
  title: string;
}

export interface ClipperOptions {
  pages: PageStore;
  /** Fetches what a link card shows; never fails for an unreachable page. */
  preview(url: string): Promise<LinkPreview>;
}

/**
 * Adds what the user clipped from a web tab to the end of a page: a link
 * card, or the text with a line naming where it came from. Clips are the
 * user's own edits: every client hears about them, the window that clipped
 * included, which may have the page open.
 */
export class Clipper {
  readonly #pages: PageStore;
  readonly #preview: ClipperOptions['preview'];

  constructor(options: ClipperOptions) {
    this.#pages = options.pages;
    this.#preview = (url) => options.preview(url);
  }

  async link(pageId: string, source: ClipSource): Promise<void> {
    // Fail before fetching anything when the page is gone.
    this.#pages.load(pageId);
    const preview = await this.#preview(source.url);
    append(this.#pages, pageId, [linkCard(preview, source.title)]);
  }

  /** Adds clipped Markdown; returns how many blocks it added, the source line included. */
  text(pageId: string, source: ClipSource, markdown: string): number {
    const blocks = [sourceLine(source), ...clippedBlocks(markdown)];
    append(this.#pages, pageId, blocks);
    return blocks.length;
  }
}

/** Clipping from web tabs into pages: the `clips.*` methods. */
export function clipFeature({
  workspace: { pages, linkPreviewer },
}: HostContext): HostFeature<Extract<RpcMethodName, `clips.${string}`>> {
  const clipper = new Clipper({
    pages,
    preview: (url) => linkPreviewer.preview(url),
  });
  return {
    handlers: {
      'clips.link': async ({ pageId, url, title }) => {
        await clipper.link(pageId, { url, title });
        return { pageId };
      },
      'clips.text': ({ pageId, url, title, markdown }) => ({
        pageId,
        blocks: clipper.text(pageId, { url, title }, markdown),
      }),
    },
  };
}

/** A link card for a fetched page; `title` stands in when it had none. */
export function linkCard(preview: LinkPreview, title = ''): Y.XmlElement {
  const card = new Y.XmlElement('linkCard');
  card.setAttribute('url', preview.url);
  card.setAttribute('title', preview.title || oneLine(title));
  card.setAttribute('description', preview.description);
  card.setAttribute('siteName', preview.siteName);
  card.setAttribute('image', preview.image ? fileUrl(preview.image) : '');
  return card;
}

/** Clipped Markdown as page blocks; refuses more than a page takes. */
export function clippedBlocks(markdown: string): Y.XmlElement[] {
  try {
    return fromMarkdown(markdown);
  } catch (error) {
    if (error instanceof MarkdownError) {
      throw new RpcError('bad_request', 'That is too much to clip at once.');
    }
    throw error;
  }
}

function append(pages: PageStore, id: string, blocks: Y.XmlElement[]): void {
  editPage(pages, id, (doc) => {
    const content = doc.getXmlFragment(PAGE_CONTENT_FIELD);
    content.insert(content.length, blocks);
  });
}

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

/** "From <title>", the title linking to the web page. */
function sourceLine({ url, title }: ClipSource): Y.XmlElement {
  const label = oneLine(title) || new URL(url).hostname;
  const run = new Y.XmlText();
  run.insert(0, 'From ');
  run.insert(5, label, { link: { href: url } });
  const paragraph = new Y.XmlElement('paragraph');
  paragraph.insert(0, [run]);
  return paragraph;
}
