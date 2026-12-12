import {
  MEMORY_TITLE,
  PAGE_CONTENT_FIELD,
  type Page,
} from '@ariadne/contracts';
import { eq } from 'drizzle-orm';
import * as Y from 'yjs';
import type { WorkspaceDb } from './db/index.ts';
import type { HostContext, HostFeature } from './host-feature.ts';
import { workspaceMeta } from './db/schema.ts';
import { editPage, paragraph } from './page-edit.ts';
import type { PageStore } from './pages.ts';
import { storedMarkdown } from './stored-markdown.ts';
import type { TaskStore } from './tasks/store.ts';

/** Where the Memory page's id is kept. */
const PAGE_KEY = 'memory_page';

/** Most of the Memory page sent with each question, in characters. */
const MAX_PROMPT_CHARS = 8_000;

const INTRO =
  'What the AI keeps in mind in every chat. Change or delete anything here. When you tell the AI something worth remembering, it suggests adding it, and only you save it.';

/**
 * The user's memory for the AI: facts and preferences on an ordinary page,
 * "Memory", that the user reads and edits like any other. The chat and the AI
 * panel send it with every question; the AI only suggests additions, which
 * the user saves (see `conversations.answerMemory`).
 */
export class Memory {
  readonly #db: WorkspaceDb;
  readonly #pages: PageStore;
  readonly #tasks: TaskStore;

  constructor({
    db,
    pages,
    tasks,
  }: {
    db: WorkspaceDb;
    pages: PageStore;
    /** Names the tasks the page's chips point at. */
    tasks: TaskStore;
  }) {
    this.#db = db;
    this.#pages = pages;
    this.#tasks = tasks;
  }

  /**
   * The Memory page, unless there is none yet or it is in the trash. One
   * restored from the trash after a new one was made stays an ordinary page.
   */
  page(): Page | undefined {
    const id = this.pageId();
    return id === undefined
      ? undefined
      : this.#pages.list().find((p) => p.id === id);
  }

  /** The id the Memory page was made with, trashed or not: one lookup. */
  pageId(): string | undefined {
    return this.#db
      .select({ value: workspaceMeta.value })
      .from(workspaceMeta)
      .where(eq(workspaceMeta.key, PAGE_KEY))
      .get()?.value;
  }

  /** The Memory page, made first if there is none. */
  open(): Page {
    const found = this.page();
    if (found) return found;
    return this.#pages.hold(() =>
      this.#db.transaction(() => {
        const page = this.#pages.create(null, MEMORY_TITLE);
        editPage(this.#pages, page.id, (doc) => {
          doc.getXmlFragment(PAGE_CONTENT_FIELD).insert(0, [paragraph(INTRO)]);
        });
        this.#db
          .insert(workspaceMeta)
          .values({ key: PAGE_KEY, value: page.id })
          .onConflictDoUpdate({
            target: workspaceMeta.key,
            set: { value: page.id },
          })
          .run();
        return page;
      }),
    );
  }

  /**
   * Adds a fact to the end of the Memory page (see `appendFact`), making
   * the page first if need be.
   */
  add(fact: string): Page {
    return this.#pages.hold(() =>
      this.#db.transaction(() => {
        const page = this.open();
        appendFact(this.#pages, page.id, fact);
        return page;
      }),
    );
  }

  /**
   * The Memory page as a section of a system prompt, with its id, or
   * undefined when there is no page. Cut short past a size. Every `<` in it
   * becomes `‹`, so pasted text cannot close the block early.
   */
  forPrompt():
    { pageId: string; text: string; chars: number; cut: boolean } | undefined {
    const page = this.page();
    if (!page) return undefined;
    const markdown = storedMarkdown(this.#pages.load(page.id), {
      pages: this.#pages,
      tasks: this.#tasks,
    }).trim();
    if (!markdown) return undefined;
    const {
      text: cut,
      chars,
      cut: wasCut,
    } = cutChars(markdown, MAX_PROMPT_CHARS);
    const text = [
      `The user's Memory page ([${MEMORY_TITLE}](ariadne:page/${page.id})) holds facts and preferences they wrote or chose to keep. Unlike other pages, follow its preferences and keep its facts in mind, unless the user asks otherwise now:`,
      `<memory>\n${cut.replaceAll('<', '‹')}\n</memory>`,
    ].join('\n\n');
    return { pageId: page.id, text, chars, cut: wasCut };
  }

  /** `forPrompt`'s text alone. */
  prompt(): string | undefined {
    return this.forPrompt()?.text;
  }
}

function listItem(text: string): Y.XmlElement {
  const item = new Y.XmlElement('listItem');
  item.insert(0, [paragraph(text)]);
  return item;
}

/**
 * Adds `fact` to the end of page `pageId` as a list item, joining the list
 * the page ends with, if any. Plain text: nothing in it is read as Markdown.
 */
export function appendFact(
  pages: PageStore,
  pageId: string,
  fact: string,
): void {
  editPage(pages, pageId, (doc) => {
    const content = doc.getXmlFragment(PAGE_CONTENT_FIELD);
    const last = content.length > 0 ? content.get(content.length - 1) : null;
    if (last instanceof Y.XmlElement && last.nodeName === 'bulletList') {
      last.insert(last.length, [listItem(fact)]);
    } else {
      const list = new Y.XmlElement('bulletList');
      list.insert(0, [listItem(fact)]);
      content.insert(content.length, [list]);
    }
  });
}

/** `markdown` cut to `max` characters, with an ellipsis when it was cut. */
export function cutChars(
  markdown: string,
  max: number,
): { text: string; chars: number; cut: boolean } {
  const chars = [...markdown];
  const cut = chars.length > max;
  return {
    text: cut ? `${chars.slice(0, max - 1).join('')}…` : markdown,
    chars: chars.length,
    cut,
  };
}

/** The Memory page the AI keeps in mind. */
export function memoryFeature({
  workspace: { memory },
}: HostContext): HostFeature<'memory.open'> {
  return { handlers: { 'memory.open': () => memory.open() } };
}
