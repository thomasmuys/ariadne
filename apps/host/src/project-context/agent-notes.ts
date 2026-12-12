import {
  type AgentNote,
  FROM_AGENTS_HEADING,
  isArchived,
  MAX_NOTE_CHARS,
  MAX_NOTES_PER_RUN,
  PAGE_CONTENT_FIELD,
  RUN_LINK_NODE,
} from '@ariadne/contracts';
import { and, asc, count, eq, gte, isNull } from 'drizzle-orm';
import * as Y from 'yjs';
import type { WorkspaceDb } from '../db/index.ts';
import { agentNotes } from '../db/project-context-schema.ts';
import { AGENT_ORIGIN } from '../origins.ts';
import { editPage } from '../page-edit.ts';
import type { PageStore } from '../pages.ts';
import type { ProjectStore } from '../projects.ts';
import { RpcError } from '../rpc.ts';
import type { ProjectMemoryStore } from './memory.ts';

type NoteRow = typeof agentNotes.$inferSelect;

/** A note that can't be saved or changed, in words for the user or agent. */
export class NoteError extends RpcError {
  constructor(message: string) {
    super('bad_request', message);
  }
}

/** The run a note comes from, as its line links to it. */
export interface NoteRun {
  id: string;
  title: string;
}

/** A note as `remember` gets it: one line of plain text. */
function oneLine(text: string): string {
  // Model text: no control or direction-changing characters on the page.
  const plain = text
    .replace(/\s+/g, ' ')
    .replace(/[\p{Cc}\u202A-\u202E\u2066-\u2069]/gu, '')
    .trim();
  return [...plain].slice(0, MAX_NOTE_CHARS).join('');
}

/** The note's day, as its line shows it after the text. */
const dayOf = (iso: string) => iso.slice(0, 10);

const toNote = (row: NoteRow): AgentNote => ({
  id: row.id,
  projectId: row.projectId,
  runId: row.runId,
  text: row.text,
  state: row.removedAt === null ? 'kept' : 'removed',
  createdAt: row.createdAt,
});

/**
 * Notes from agents (#1076): what an agent learned about a project and
 * saved with `remember`. Each goes at once at the end of the list under
 * **From agents** on the project's Memory page, as "text (date, run)",
 * and a row here remembers it, so its run can undo or edit that line and
 * the Memory tile can count notes the user hasn't seen
 * (`ProjectMemoryStore.newNotes`). The page stays the
 * one place the note lives: the user may change or delete the line like
 * any other.
 */
export class AgentNotes {
  readonly #db: WorkspaceDb;
  readonly #pages: PageStore;
  readonly #projects: ProjectStore;
  readonly #memory: ProjectMemoryStore;
  readonly #now: () => Date;

  constructor(options: {
    db: WorkspaceDb;
    pages: PageStore;
    projects: ProjectStore;
    memory: ProjectMemoryStore;
    now?: () => Date;
  }) {
    this.#db = options.db;
    this.#pages = options.pages;
    this.#projects = options.projects;
    this.#memory = options.memory;
    this.#now = options.now ?? (() => new Date());
  }

  /**
   * Saves `text` under **From agents** on the project's Memory page, making
   * the page and the heading first if need be. Refused for an archived
   * project, empty text, and past `MAX_NOTES_PER_RUN` for one run.
   */
  remember(
    projectId: string,
    text: string,
    run: NoteRun | undefined,
  ): AgentNote {
    if (isArchived(this.#projects.get(projectId)))
      throw new NoteError('This project is archived: restore it first.');
    const line = oneLine(text);
    if (!line) throw new NoteError('There is nothing to remember.');
    this.#checkRoom(projectId, line, run);
    const row: NoteRow = {
      id: crypto.randomUUID(),
      projectId,
      runId: run?.id ?? null,
      text: line,
      createdAt: this.#now().toISOString(),
      removedAt: null,
    };
    return this.#pages.hold(() =>
      this.#db.transaction(() => {
        const page = this.#memory.open(projectId);
        editPage(
          this.#pages,
          page.id,
          (doc) => addNote(doc, noteLine(row, run)),
          AGENT_ORIGIN,
        );
        this.#db.insert(agentNotes).values(row).run();
        return toNote(row);
      }),
    );
  }

  /**
   * Refuses a note already kept in the project, and more than
   * `MAX_NOTES_PER_RUN` from one run, or a day's worth from agents outside
   * a run, so a looping agent can't fill the page.
   */
  #checkRoom(projectId: string, line: string, run: NoteRun | undefined): void {
    const kept = and(
      eq(agentNotes.projectId, projectId),
      eq(agentNotes.text, line),
      isNull(agentNotes.removedAt),
    );
    if (
      this.#db.select({ id: agentNotes.id }).from(agentNotes).where(kept).get()
    )
      throw new NoteError(
        "This is already on the project's Memory page, under From agents.",
      );
    const dayAgo = new Date(this.#now().getTime() - 86_400_000).toISOString();
    const mine = run
      ? eq(agentNotes.runId, run.id)
      : and(
          eq(agentNotes.projectId, projectId),
          isNull(agentNotes.runId),
          gte(agentNotes.createdAt, dayAgo),
        );
    const saved =
      this.#db.select({ n: count() }).from(agentNotes).where(mine).get()?.n ??
      0;
    if (saved < MAX_NOTES_PER_RUN) return;
    throw new NoteError(
      run
        ? `This run already saved ${MAX_NOTES_PER_RUN} notes, the most one run may save. Put what matters most in one note, or ask the user.`
        : `Agents outside a run saved ${MAX_NOTES_PER_RUN} notes to this project today, the most for a day. Ask the user to add more.`,
    );
  }

  #row(id: string): NoteRow {
    const row = this.#db
      .select()
      .from(agentNotes)
      .where(eq(agentNotes.id, id))
      .get();
    if (!row) throw new NoteError('That note is gone.');
    return row;
  }

  /**
   * The note's line on its project's Memory page, changed by `change`;
   * false when the user changed or deleted the line, which is left alone.
   */
  #onPage(row: NoteRow, change: (item: Y.XmlElement) => void): boolean {
    const page = this.#memory.page(row.projectId);
    return (
      page !== undefined &&
      editPage(this.#pages, page.id, (doc) => {
        const item = findNote(doc, row);
        if (item) change(item);
        return item !== undefined;
      })
    );
  }

  /**
   * Undo: takes the note's line off the page. A line the user changed or
   * deleted there is theirs now and stays as it is; either way the note no
   * longer counts as the agent's.
   */
  remove(id: string): AgentNote {
    const row = this.#row(id);
    if (row.removedAt !== null) return toNote(row);
    return this.#pages.hold(() =>
      this.#db.transaction(() => {
        this.#onPage(row, removeItem);
        const removedAt = this.#now().toISOString();
        this.#db
          .update(agentNotes)
          .set({ removedAt })
          .where(eq(agentNotes.id, id))
          .run();
        return toNote({ ...row, removedAt });
      }),
    );
  }

  /** Edit: the note's line says `text` instead, keeping its date and run. */
  edit(id: string, text: string): AgentNote {
    const row = this.#row(id);
    if (row.removedAt !== null)
      throw new NoteError('This note was taken off the Memory page.');
    const line = oneLine(text);
    if (!line) throw new NoteError('A note needs some text.');
    if (line === row.text) return toNote(row);
    return this.#pages.hold(() =>
      this.#db.transaction(() => {
        if (!this.#onPage(row, (item) => setNoteText(item, row.text, line)))
          throw new NoteError(
            'This note was changed or deleted on the Memory page. Open the page to change it there.',
          );
        this.#db
          .update(agentNotes)
          .set({ text: line })
          .where(eq(agentNotes.id, id))
          .run();
        return toNote({ ...row, text: line });
      }),
    );
  }

  /** The notes run `runId` saved, oldest first. */
  ofRun(runId: string): AgentNote[] {
    return this.#db
      .select()
      .from(agentNotes)
      .where(eq(agentNotes.runId, runId))
      .orderBy(asc(agentNotes.createdAt))
      .all()
      .map(toNote);
  }
}

// ── The page ───────────────────────────────────────────────────────────────

/** What a note's line holds: its text, then "(date" and the run's link. */
function noteLine(row: NoteRow, run: NoteRun | undefined): Y.XmlElement {
  const paragraph = new Y.XmlElement('paragraph');
  const day = dayOf(row.createdAt);
  if (!run) {
    paragraph.insert(0, [new Y.XmlText(`${row.text} (${day})`)]);
  } else {
    const link = new Y.XmlElement(RUN_LINK_NODE);
    link.setAttribute('runId', run.id);
    link.setAttribute('title', run.title);
    paragraph.insert(0, [
      new Y.XmlText(`${row.text} (${day}, `),
      link,
      new Y.XmlText(')'),
    ]);
  }
  const item = new Y.XmlElement('listItem');
  item.insert(0, [paragraph]);
  return item;
}

const isElement = (node: unknown, name: string): node is Y.XmlElement =>
  node instanceof Y.XmlElement && node.nodeName === name;

/** Whether `node` is the **From agents** heading. */
function isNotesHeading(node: unknown): boolean {
  if (!isElement(node, 'heading')) return false;
  const text = node
    .toArray()
    .map((part) => (part instanceof Y.XmlText ? String(part) : ''))
    .join('');
  return text.trim() === FROM_AGENTS_HEADING;
}

/** The page's **From agents** heading's place among its blocks, or -1. */
function headingAt(content: Y.XmlFragment): number {
  return content.toArray().findIndex(isNotesHeading);
}

/** Adds `item` at the end of the list under **From agents**. */
function addNote(doc: Y.Doc, item: Y.XmlElement): void {
  const content = doc.getXmlFragment(PAGE_CONTENT_FIELD);
  const at = headingAt(content);
  if (at < 0) {
    const heading = new Y.XmlElement('heading');
    // Stored as a number, as the editor stores it.
    heading.setAttribute('level', 2 as unknown as string);
    heading.insert(0, [new Y.XmlText(FROM_AGENTS_HEADING)]);
    const list = new Y.XmlElement('bulletList');
    list.insert(0, [item]);
    content.insert(content.length, [heading, list]);
    return;
  }
  const next = at + 1 < content.length ? content.get(at + 1) : undefined;
  if (isElement(next, 'bulletList')) {
    next.insert(next.length, [item]);
    return;
  }
  const list = new Y.XmlElement('bulletList');
  list.insert(0, [item]);
  content.insert(at + 1, [list]);
}

/** The text of a note's line before its date, and its run link's id. */
function lineOf(item: Y.XmlElement): { lead: string; runId: string | null } {
  const paragraph = item.get(0);
  if (!isElement(paragraph, 'paragraph')) return { lead: '', runId: null };
  const parts = paragraph.toArray();
  const first = parts[0];
  const link = parts.find((part): part is Y.XmlElement =>
    isElement(part, RUN_LINK_NODE),
  );
  const runId = link?.getAttribute('runId') as unknown;
  return {
    lead: first instanceof Y.XmlText ? String(first) : '',
    runId: link ? (typeof runId === 'string' ? runId : '') : null,
  };
}

/** Deepest nesting looked into for a note's line: far past any real list. */
const MAX_DEPTH = 32;

/** Every list item in the page, down to `MAX_DEPTH`. */
function listItems(
  node: Y.XmlFragment | Y.XmlElement,
  depth = 0,
): Y.XmlElement[] {
  if (depth > MAX_DEPTH) return [];
  return node
    .toArray()
    .flatMap((child) =>
      child instanceof Y.XmlElement
        ? [
            ...(child.nodeName === 'listItem' ? [child] : []),
            ...listItems(child, depth + 1),
          ]
        : [],
    );
}

/**
 * The note's line, wherever the user moved it: a list item that starts
 * with the note's text and date and links to its run. Undefined once the
 * user changed or deleted it.
 */
function findNote(doc: Y.Doc, row: NoteRow): Y.XmlElement | undefined {
  const start = `${row.text} (${dayOf(row.createdAt)}`;
  return listItems(doc.getXmlFragment(PAGE_CONTENT_FIELD)).find((item) => {
    const { lead, runId } = lineOf(item);
    return lead.startsWith(start) && runId === row.runId;
  });
}

/** Takes a note's line out, and its list and heading once they are empty. */
function removeItem(item: Y.XmlElement): void {
  const list = item.parent;
  if (!(list instanceof Y.XmlElement)) return;
  const at = list.toArray().indexOf(item);
  list.delete(at, 1);
  if (list.length > 0) return;
  const holder = list.parent;
  if (!(holder instanceof Y.XmlFragment) && !(holder instanceof Y.XmlElement))
    return;
  const blocks = holder.toArray();
  const listAt = blocks.indexOf(list);
  holder.delete(listAt, 1);
  const heading = blocks[listAt - 1];
  const after = blocks[listAt + 1];
  const lonely =
    isNotesHeading(heading) &&
    (after === undefined || isElement(after, 'heading'));
  if (lonely) holder.delete(listAt - 1, 1);
}

/** Puts `text` in place of the note's old text at the start of its line. */
function setNoteText(item: Y.XmlElement, old: string, text: string): void {
  const paragraph = item.get(0);
  const first = isElement(paragraph, 'paragraph') ? paragraph.get(0) : null;
  // `findNote` found the line by this text, so it is there.
  if (!(first instanceof Y.XmlText)) return;
  first.delete(0, old.length);
  first.insert(0, text);
}
