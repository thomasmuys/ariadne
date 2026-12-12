import {
  isArchived,
  MAX_PROJECT_MEMORY_CHARS,
  PAGE_CONTENT_FIELD,
  PROJECT_MEMORY_TITLE,
  type Page,
  type ProjectMemory,
  type ToldPage,
} from '@ariadne/contracts';
import { and, count, eq, gt, isNotNull, isNull } from 'drizzle-orm';
import { inside } from '../ai/prompt-blocks.ts';
import type { WorkspaceDb } from '../db/index.ts';
import { agentNotes, projectContext } from '../db/project-context-schema.ts';
import { pages as pageRows } from '../db/schema.ts';
import { appendFact, cutChars, type Memory } from '../memory.ts';
import { editPage, paragraph } from '../page-edit.ts';
import type { PageStore } from '../pages.ts';
import type { ProjectStore } from '../projects.ts';
import { storedMarkdown } from '../stored-markdown.ts';
import type { TaskStore } from '../tasks/store.ts';

/** The line a new project Memory page starts with; it is not sent. */
export const PROJECT_MEMORY_INTRO =
  'What chats and agents keep in mind in this project, beside your own Memory page. Add to it, change or delete anything here.';

/** A Memory page as a chat or run gets it. */
export interface MemoryPrompt {
  /** The block to put in the system prompt or before the first message. */
  text: string;
  /** What it was told, for What it was told and the Used line. */
  told: ToldPage;
}

/** Both Memory pages as a chat reply or a run gets them. */
/** What chats use of project memory; tests pass the user's page only. */
export type ChatMemory = Pick<
  ProjectMemoryStore,
  'forPrompt' | 'add' | 'guarded' | 'takes'
>;

export interface MemoriesPrompt {
  /** The user's own Memory page, unless the project turned it off. */
  personal: MemoryPrompt | undefined;
  /** The project's Memory page, if it has one with something on it. */
  project: MemoryPrompt | undefined;
}

/** The Markdown without the starting line the host wrote. */
function withoutIntro(markdown: string): string {
  return markdown.startsWith(PROJECT_MEMORY_INTRO)
    ? markdown.slice(PROJECT_MEMORY_INTRO.length).trim()
    : markdown;
}

/** Lines with something on them. */
const linesOf = (markdown: string): number =>
  markdown.split('\n').filter((line) => line.trim() !== '').length;

/**
 * A project's memory: what has been learned about the project, on an
 * ordinary page, "Memory", that every chat and agent run in the project
 * keeps in mind beside the user's own Memory page. The user writes it like
 * any page, with its history and undo; **Remember in project** and saved
 * chat suggestions add to its end.
 */
export class ProjectMemoryStore {
  readonly #db: WorkspaceDb;
  readonly #pages: PageStore;
  readonly #tasks: TaskStore;
  readonly #projects: ProjectStore;
  readonly #personal: Memory;

  constructor({
    db,
    pages,
    tasks,
    projects,
    memory,
  }: {
    db: WorkspaceDb;
    pages: PageStore;
    /** Names the tasks the page's chips point at. */
    tasks: TaskStore;
    projects: ProjectStore;
    /** The user's own Memory page, which projects use unless turned off. */
    memory: Memory;
  }) {
    this.#db = db;
    this.#pages = pages;
    this.#tasks = tasks;
    this.#projects = projects;
    this.#personal = memory;
  }

  /** The project's row, if it has one. */
  #row(projectId: string) {
    return this.#db
      .select({
        pageId: projectContext.memoryPageId,
        usePersonal: projectContext.usePersonalMemory,
        seenAt: projectContext.memorySeenAt,
      })
      .from(projectContext)
      .where(eq(projectContext.projectId, projectId))
      .get();
  }

  /**
   * The id of the project's Memory page while it is out of the trash: one
   * lookup, so each chat and run start stays cheap.
   */
  #liveId(projectId: string): string | undefined {
    return this.#db
      .select({ id: pageRows.id })
      .from(projectContext)
      .innerJoin(pageRows, eq(pageRows.id, projectContext.memoryPageId))
      .where(
        and(
          eq(projectContext.projectId, projectId),
          isNull(pageRows.trashedAt),
        ),
      )
      .get()?.id;
  }

  /** The project's Memory page, unless it has none or it is in the trash. */
  page(projectId: string): Page | undefined {
    const id = this.#liveId(projectId);
    return id === undefined
      ? undefined
      : this.#pages.list().find((page) => page.id === id);
  }

  /** Every project that keeps a Memory page, trashed or not. */
  projectsWithPages(): { projectId: string; pageId: string }[] {
    return this.#db
      .select({
        projectId: projectContext.projectId,
        pageId: projectContext.memoryPageId,
      })
      .from(projectContext)
      .where(isNotNull(projectContext.memoryPageId))
      .all()
      .flatMap(({ projectId, pageId }) =>
        pageId === null ? [] : [{ projectId, pageId }],
      );
  }

  /** The project whose Memory page `pageId` is, if any. */
  projectOfPage(pageId: string): string | undefined {
    return this.#db
      .select({ projectId: projectContext.projectId })
      .from(projectContext)
      .where(eq(projectContext.memoryPageId, pageId))
      .get()?.projectId;
  }

  /**
   * The project's Memory page, made first if there is none: among its
   * top-level pages, right after its Instructions page when that is one.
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
          PROJECT_MEMORY_TITLE,
          undefined,
          projectId,
        );
        editPage(this.#pages, made.id, (doc) => {
          doc
            .getXmlFragment(PAGE_CONTENT_FIELD)
            .insert(0, [paragraph(PROJECT_MEMORY_INTRO)]);
        });
        const page = this.#pages
          .move(
            made.id,
            null,
            this.#placeOf(projectId, made.id),
            undefined,
            projectId,
          )
          .find((each) => each.id === made.id);
        this.#db
          .insert(projectContext)
          .values({ projectId, memoryPageId: made.id })
          .onConflictDoUpdate({
            target: projectContext.projectId,
            set: { memoryPageId: made.id },
          })
          .run();
        return page ?? made;
      }),
    );
  }

  /** Where a new Memory page goes: after the Instructions page, or first. */
  #placeOf(projectId: string, madeId: string): number {
    const instructionsId = this.#db
      .select({ id: projectContext.instructionsPageId })
      .from(projectContext)
      .where(eq(projectContext.projectId, projectId))
      .get()?.id;
    const top = this.#pages
      .list()
      .filter(
        (page) =>
          page.projectId === projectId &&
          page.parentId === null &&
          page.id !== madeId,
      )
      .sort((a, b) => a.position - b.position);
    const at = top.findIndex((page) => page.id === instructionsId);
    return at + 1;
  }

  /**
   * Adds `text` to the end of the project's Memory page as a list item,
   * making the page first if need be. Answers with the page's id and its
   * state before, for Undo.
   */
  add(projectId: string, text: string): { pageId: string; before: Uint8Array } {
    const fact = text.replace(/\s+/g, ' ').trim();
    return this.#pages.hold(() =>
      this.#db.transaction(() => {
        const page = this.open(projectId);
        const before = this.#pages.load(page.id);
        appendFact(this.#pages, page.id, fact);
        return { pageId: page.id, before };
      }),
    );
  }

  /** Switches **Use my Memory in this project**. */
  setUsePersonal(projectId: string, use: boolean): ProjectMemory {
    // Refuses a project that is gone.
    this.#projects.get(projectId);
    this.#db
      .insert(projectContext)
      .values({ projectId, usePersonalMemory: use })
      .onConflictDoUpdate({
        target: projectContext.projectId,
        set: { usePersonalMemory: use },
      })
      .run();
    return this.read(projectId);
  }

  /**
   * Notes agents saved (`AgentNotes`) and still on the page since the user
   * last opened it, for the Memory tile.
   */
  newNotes(projectId: string): number {
    const seenAt = this.#row(projectId)?.seenAt ?? null;
    return (
      this.#db
        .select({ n: count() })
        .from(agentNotes)
        .where(
          and(
            eq(agentNotes.projectId, projectId),
            isNull(agentNotes.removedAt),
            seenAt === null ? undefined : gt(agentNotes.createdAt, seenAt),
          ),
        )
        .get()?.n ?? 0
    );
  }

  /** The user opened the Memory page: no note from agents is new now. */
  seen(projectId: string, at: string): ProjectMemory {
    this.#db
      .insert(projectContext)
      .values({ projectId, memorySeenAt: at })
      .onConflictDoUpdate({
        target: projectContext.projectId,
        set: { memorySeenAt: at },
      })
      .run();
    return this.read(projectId);
  }

  /** Whether chats and runs in the project get the user's own Memory page. */
  usesPersonal(projectId: string): boolean {
    return this.#row(projectId)?.usePersonal ?? true;
  }

  /** The page's Markdown as agents read it, chips named, without the intro. */
  #markdown(pageId: string): string {
    return withoutIntro(
      storedMarkdown(this.#pages.load(pageId), {
        pages: this.#pages,
        tasks: this.#tasks,
      }).trim(),
    );
  }

  /** The project's memory and its size, as the app shows them. */
  read(projectId: string): ProjectMemory {
    const usePersonal = this.usesPersonal(projectId);
    const pageId = this.#liveId(projectId);
    if (pageId === undefined)
      return {
        projectId,
        pageId: null,
        chars: 0,
        lines: 0,
        cut: false,
        usePersonal,
        newNotes: 0,
      };
    const markdown = this.#markdown(pageId);
    const chars = [...markdown].length;
    return {
      projectId,
      pageId,
      chars,
      lines: linesOf(markdown),
      cut: chars > MAX_PROJECT_MEMORY_CHARS,
      usePersonal,
      newNotes: this.newNotes(projectId),
    };
  }

  /**
   * The project's Memory page as a section of a prompt, or undefined when
   * it has nothing on it. Keeps the page as it is as a version, which What
   * it was told opens.
   */
  #projectPrompt(projectId: string): MemoryPrompt | undefined {
    const pageId = this.#liveId(projectId);
    if (pageId === undefined) return undefined;
    const markdown = this.#markdown(pageId);
    if (!markdown) return undefined;
    const { text, chars, cut } = cutChars(markdown, MAX_PROJECT_MEMORY_CHARS);
    const intro = [
      `This project's Memory page ([${PROJECT_MEMORY_TITLE}](ariadne:page/${pageId})) holds what the user and agents learned about the project. Keep its facts in mind for all work in it, unless the user says otherwise now.`,
      ...(cut ? ['Only its start fits here: read_page reads the rest.'] : []),
    ].join(' ');
    return {
      text: `${intro}\n\n<project-memory>\n${inside('project-memory', text)}\n</project-memory>`,
      told: toldOf(this.#pages, pageId, chars, cut),
    };
  }

  /** The user's own Memory page as a section of a prompt, if it has text. */
  #personalPrompt(): MemoryPrompt | undefined {
    const found = this.#personal.forPrompt();
    if (!found) return undefined;
    return {
      text: found.text,
      told: toldOf(this.#pages, found.pageId, found.chars, found.cut),
    };
  }

  /** Whether facts can go to the project's page: not while it is archived. */
  takes(projectId: string): boolean {
    return !isArchived(this.#projects.get(projectId));
  }

  /**
   * The ids of both Memory pages a chat in project `projectId` may not
   * change, whether or not its prompt carries them.
   */
  guarded(projectId: string | null): string[] {
    const project =
      projectId === null ? undefined : this.#row(projectId)?.pageId;
    return [this.#personal.pageId(), project ?? undefined].filter(
      (id): id is string => id !== undefined,
    );
  }

  /**
   * Both Memory pages for a chat reply or an agent run in project
   * `projectId` (none: outside a project, which gets the user's own page
   * only).
   */
  forPrompt(projectId: string | null): MemoriesPrompt {
    if (projectId === null)
      return { personal: this.#personalPrompt(), project: undefined };
    return {
      personal: this.usesPersonal(projectId)
        ? this.#personalPrompt()
        : undefined,
      project: this.#projectPrompt(projectId),
    };
  }
}

/** A page as an agent got it, kept as a version to open later. */
function toldOf(
  pages: PageStore,
  pageId: string,
  chars: number,
  cut: boolean,
): ToldPage {
  const version = pages.keepVersion(pageId);
  return {
    pageId,
    versionId: version?.id ?? null,
    versionAt: version?.createdAt ?? null,
    chars,
    cut,
  };
}

/**
 * Both Memory pages as a workspace without project memory gives them (the
 * chat's tests): the user's own page only, and nowhere to add to a
 * project's.
 */
export function personalMemoryOnly(
  memory: Memory,
  pages: PageStore,
): ChatMemory {
  return {
    takes: () => false,
    guarded: () => {
      const id = memory.pageId();
      return id === undefined ? [] : [id];
    },
    forPrompt: () => {
      const found = memory.forPrompt();
      return {
        personal: found && {
          text: found.text,
          told: toldOf(pages, found.pageId, found.chars, found.cut),
        },
        project: undefined,
      };
    },
    add: () => {
      throw new Error('This workspace keeps no project memory.');
    },
  };
}
