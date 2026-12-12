import {
  cutInstructions,
  INSTRUCTIONS_HEADINGS,
  INSTRUCTIONS_TITLE,
  instructionsLevel,
  MAX_INSTRUCTIONS_BYTES,
  PAGE_CONTENT_FIELD,
  saysSomething,
  type Page,
  type ProjectInstructions,
  type ToldInstructions,
} from '@ariadne/contracts';
import { createHash } from 'node:crypto';
import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import * as Y from 'yjs';
import { inside } from '../ai/prompt-blocks.ts';
import type { WorkspaceDb } from '../db/index.ts';
import { projectContext } from '../db/project-context-schema.ts';
import { pages as pageRows } from '../db/schema.ts';
import { editPage } from '../page-edit.ts';
import type { PageStore } from '../pages.ts';
import type { ProjectStore } from '../projects.ts';
import { storedMarkdown } from '../stored-markdown.ts';
import type { TaskStore } from '../tasks/store.ts';

/** Instructions as a chat or a run gets them. */
export interface InstructionsPrompt {
  pageId: string;
  /** The block to put in the system prompt or before the first message. */
  text: string;
  /** Past `MAX_INSTRUCTIONS_BYTES`: only the start went in. */
  cut: boolean;
  /** What it was told, for What it was told. */
  told: ToldInstructions;
}

/** A fingerprint of instructions' Markdown, as `ProjectInstructions.digest`. */
const digestOf = (markdown: string): string =>
  createHash('sha256').update(markdown).digest('hex').slice(0, 32);

/** What the prompt block's text says when the instructions were cut. */
const CUT_NOTE = `[…cut at ${MAX_INSTRUCTIONS_BYTES / 1024} KB: the page goes on]`;

/** A heading of `level` with `text`, as the editor stores it. */
function heading(text: string, level: number): Y.XmlElement {
  const element = new Y.XmlElement('heading');
  // y-prosemirror keeps node attributes as they are, and Tiptap's heading
  // reads `level` as a number, as `markdown/parse.ts` stores it.
  element.setAttribute('level', level as unknown as string);
  element.insert(0, [new Y.XmlText(text)]);
  return element;
}

/**
 * A project's instructions: how work is done in it, on an ordinary page,
 * "Instructions", that every chat and agent run in the project follows.
 * The user writes it like any page, with its history and undo; the project
 * remembers which page it is in `project_context`.
 */
export class ProjectInstructionsStore {
  readonly #db: WorkspaceDb;
  readonly #pages: PageStore;
  readonly #tasks: TaskStore;
  readonly #projects: ProjectStore;

  constructor({
    db,
    pages,
    tasks,
    projects,
  }: {
    db: WorkspaceDb;
    pages: PageStore;
    /** Names the tasks the page's chips point at. */
    tasks: TaskStore;
    projects: ProjectStore;
  }) {
    this.#db = db;
    this.#pages = pages;
    this.#tasks = tasks;
    this.#projects = projects;
  }

  /** The id of the page project `projectId` keeps, trashed or not. */
  #storedId(projectId: string): string | undefined {
    return (
      this.#db
        .select({ pageId: projectContext.instructionsPageId })
        .from(projectContext)
        .where(eq(projectContext.projectId, projectId))
        .get()?.pageId ?? undefined
    );
  }

  /**
   * The project's Instructions page, unless it has none or it is in the
   * trash. One restored from the trash after a new one was made stays an
   * ordinary page.
   */
  page(projectId: string): Page | undefined {
    const id = this.#storedId(projectId);
    return id === undefined
      ? undefined
      : this.#pages.list().find((page) => page.id === id);
  }

  /**
   * The id of the project's Instructions page while it is out of the trash:
   * one lookup, so each chat and run start stays cheap however many pages
   * the workspace has.
   */
  #liveId(projectId: string): string | undefined {
    return this.#db
      .select({ id: pageRows.id })
      .from(projectContext)
      .innerJoin(pageRows, eq(pageRows.id, projectContext.instructionsPageId))
      .where(
        and(
          eq(projectContext.projectId, projectId),
          isNull(pageRows.trashedAt),
        ),
      )
      .get()?.id;
  }

  /** Every project that keeps an Instructions page, trashed or not. */
  projectsWithPages(): { projectId: string; pageId: string }[] {
    return this.#db
      .select({
        projectId: projectContext.projectId,
        pageId: projectContext.instructionsPageId,
      })
      .from(projectContext)
      .where(isNotNull(projectContext.instructionsPageId))
      .all()
      .flatMap(({ projectId, pageId }) =>
        pageId === null ? [] : [{ projectId, pageId }],
      );
  }

  /**
   * The project's Instructions page, made first if there is none: first
   * among its top-level pages, with the starter headings.
   */
  open(projectId: string): Page {
    // Refuses a project that is gone.
    this.#projects.get(projectId);
    const found = this.page(projectId);
    if (found) return found;
    return this.#pages.hold(() =>
      this.#db.transaction(() => {
        const made = this.#pages.create(
          null,
          INSTRUCTIONS_TITLE,
          undefined,
          projectId,
        );
        editPage(this.#pages, made.id, (doc) => {
          doc.getXmlFragment(PAGE_CONTENT_FIELD).insert(
            0,
            INSTRUCTIONS_HEADINGS.flatMap((text) => [
              heading(text, 2),
              new Y.XmlElement('paragraph'),
            ]),
          );
        });
        const page = this.#pages
          .move(made.id, null, 0, undefined, projectId)
          .find((each) => each.id === made.id);
        this.#db
          .insert(projectContext)
          .values({ projectId, instructionsPageId: made.id })
          .onConflictDoUpdate({
            target: projectContext.projectId,
            set: { instructionsPageId: made.id },
          })
          .run();
        return page ?? made;
      }),
    );
  }

  /** The page's Markdown as agents read it, chips named. */
  #markdown(pageId: string): string {
    return storedMarkdown(this.#pages.load(pageId), {
      pages: this.#pages,
      tasks: this.#tasks,
    }).trim();
  }

  /** Whether the user chose to use the repository's file only. */
  #fileOnly(projectId: string): boolean {
    return (
      this.#db
        .select({ fileOnly: projectContext.repositoryFileOnly })
        .from(projectContext)
        .where(eq(projectContext.projectId, projectId))
        .get()?.fileOnly ?? false
    );
  }

  /**
   * Stops sending the page to chats and runs (`fileOnly`), once the
   * repository's AGENTS.md holds the instructions, or sends it again.
   */
  setFileOnly(projectId: string, fileOnly: boolean): ProjectInstructions {
    // Refuses a project that is gone.
    this.#projects.get(projectId);
    this.#db
      .insert(projectContext)
      .values({ projectId, repositoryFileOnly: fileOnly })
      .onConflictDoUpdate({
        target: projectContext.projectId,
        set: { repositoryFileOnly: fileOnly },
      })
      .run();
    return this.read(projectId);
  }

  /** The project's instructions and their size, as the app shows them. */
  read(projectId: string): ProjectInstructions {
    const fileOnly = this.#fileOnly(projectId);
    const page = this.page(projectId);
    if (!page)
      return {
        projectId,
        pageId: null,
        chars: 0,
        level: 'ok',
        followed: false,
        fileOnly,
        digest: null,
      };
    const markdown = this.#markdown(page.id);
    const followed = !fileOnly && saysSomething(markdown);
    return {
      projectId,
      pageId: page.id,
      chars: [...markdown].length,
      level: instructionsLevel(markdown),
      followed,
      fileOnly,
      digest: followed ? digestOf(markdown) : null,
    };
  }

  /**
   * The page's Markdown, for saving into a repository's AGENTS.md, or
   * undefined when it says nothing (or is in the trash). Sent or not.
   */
  markdownOf(projectId: string): string | undefined {
    const pageId = this.#liveId(projectId);
    if (pageId === undefined) return undefined;
    const markdown = this.#markdown(pageId);
    return saysSomething(markdown) ? markdown : undefined;
  }

  /**
   * The instructions' text, cut to the limit, or undefined for none (or
   * when the repository's file is used instead). Keeps the page as it is
   * as a version, which What it was told opens.
   */
  #text(
    projectId: string,
  ):
    | { pageId: string; text: string; cut: boolean; told: ToldInstructions }
    | undefined {
    if (this.#fileOnly(projectId)) return undefined;
    const pageId = this.#liveId(projectId);
    if (pageId === undefined) return undefined;
    const markdown = this.#markdown(pageId);
    if (!saysSomething(markdown)) return undefined;
    const { text, cut } = cutInstructions(markdown);
    const version = this.#pages.keepVersion(pageId);
    return {
      pageId,
      text: inside(
        'project-instructions',
        cut ? `${text}\n\n${CUT_NOTE}` : text,
      ),
      cut,
      told: {
        pageId,
        versionId: version?.id ?? null,
        versionAt: version?.createdAt ?? null,
        chars: [...markdown].length,
        cut,
        digest: digestOf(markdown),
      },
    };
  }

  /**
   * The project's instructions as a section of a chat's system prompt, or
   * undefined when it has none to follow.
   */
  forChat(projectId: string): InstructionsPrompt | undefined {
    const found = this.#text(projectId);
    if (!found) return undefined;
    const intro = [
      `This project's Instructions page ([${INSTRUCTIONS_TITLE}](ariadne:page/${found.pageId})) says how work is done in it. The user wrote it for every chat in the project: follow it, unless the user asks otherwise now. Where a repository's own instruction files (AGENTS.md, CLAUDE.md) disagree, the Instructions page wins.`,
      ...(found.cut
        ? ['It is longer than chats get: read_page reads the rest.']
        : []),
    ].join(' ');
    return {
      ...found,
      text: `${intro}\n\n<project-instructions>\n${found.text}\n</project-instructions>`,
    };
  }

  /**
   * The project's instructions for an agent run, to add to its system
   * prompt or put before its first message, or undefined for none.
   */
  forRun(projectId: string): InstructionsPrompt | undefined {
    const found = this.#text(projectId);
    if (!found) return undefined;
    const { name } = this.#projects.get(projectId);
    const named = JSON.stringify(name.replace(/\s+/g, ' ').trim());
    const intro = `The user wrote these instructions for their project ${named} in Ariadne, for every agent that works in it. Follow them for all work in this run. Where they disagree with a repository's own instruction files (AGENTS.md, CLAUDE.md), these instructions win. Links written ariadne:page/<id> point at other Ariadne pages, which Ariadne's read_page tool reads when you have it; these instructions are the page ${found.pageId}.`;
    return {
      ...found,
      text: `${intro}\n\n<project-instructions>\n${found.text}\n</project-instructions>`,
    };
  }

  /**
   * Why agents and the chat may not change page `pageId`, when it is a
   * project's Instructions page: every later chat and run follows it, so
   * text an agent read (a mail, a web page) must not make its way there.
   */
  userOnly(pageId: string): string | undefined {
    return this.projectOfPage(pageId) === undefined
      ? undefined
      : `Only the user changes a project's ${INSTRUCTIONS_TITLE} page. Tell them what you would change instead.`;
  }

  /** The project whose Instructions page `pageId` is, if any. */
  projectOfPage(pageId: string): string | undefined {
    return this.#db
      .select({ projectId: projectContext.projectId })
      .from(projectContext)
      .where(eq(projectContext.instructionsPageId, pageId))
      .get()?.projectId;
  }
}
