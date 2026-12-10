import { MAX_SAVED_PROMPTS, type SavedPrompt } from '@ariadne/contracts';
import { eq, isNull, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { WorkspaceDb } from '../../db/index.ts';
import { savedPrompts } from '../../db/prompts-schema.ts';
import { projects } from '../../db/schema.ts';
import { RunError } from '../run-error.ts';

type Row = typeof savedPrompts.$inferSelect;
type Tx = Pick<WorkspaceDb, 'select' | 'insert' | 'update' | 'delete'>;

/** A prompt as the user saves it, checked by the contract. */
export interface PromptInput {
  name: string;
  prompt: string;
  projectId: string | null;
}

const fold = (name: string) => name.toLowerCase();

/**
 * Saved prompts: run prompts kept under a name, for one project or for all.
 * Names are unique, ignoring case, among the prompts kept in the same place
 * (a project's own, or those for every project).
 */
export class PromptStore {
  readonly #db: WorkspaceDb;
  readonly #now: () => Date;

  constructor(options: { db: WorkspaceDb; now: () => Date }) {
    this.#db = options.db;
    this.#now = options.now;
  }

  /** Every prompt, by name. */
  list(): SavedPrompt[] {
    return this.#db
      .select()
      .from(savedPrompts)
      .orderBy(sql`${savedPrompts.name} collate nocase`, sql`rowid`)
      .all();
  }

  create(input: PromptInput): SavedPrompt {
    return this.#db.transaction((tx) => {
      const [{ count } = { count: 0 }] = tx
        .select({ count: sql<number>`count(*)` })
        .from(savedPrompts)
        .all();
      if (count >= MAX_SAVED_PROMPTS)
        throw new RunError(
          `Ariadne keeps at most ${MAX_SAVED_PROMPTS} prompts. Delete one first.`,
        );
      requireProject(tx, input.projectId);
      checkName(siblings(tx, input.projectId), input.name);
      const now = this.#now().toISOString();
      const row: Row = {
        id: randomUUID(),
        ...input,
        createdAt: now,
        updatedAt: now,
      };
      tx.insert(savedPrompts).values(row).run();
      return row;
    });
  }

  rename(id: string, name: string): SavedPrompt {
    return this.#db.transaction((tx) => {
      const before = requirePrompt(tx, id);
      checkName(
        siblings(tx, before.projectId).filter((row) => row.id !== id),
        name,
      );
      const change = { name, updatedAt: this.#now().toISOString() };
      tx.update(savedPrompts).set(change).where(eq(savedPrompts.id, id)).run();
      return { ...before, ...change };
    });
  }

  delete(id: string): void {
    this.#db.transaction((tx) => {
      requirePrompt(tx, id);
      tx.delete(savedPrompts).where(eq(savedPrompts.id, id)).run();
    });
  }
}

/** The prompts kept in the same place as one for `projectId`. */
function siblings(tx: Tx, projectId: string | null): Row[] {
  return tx
    .select()
    .from(savedPrompts)
    .where(
      projectId === null
        ? isNull(savedPrompts.projectId)
        : eq(savedPrompts.projectId, projectId),
    )
    .all();
}

function checkName(rows: readonly Row[], name: string): void {
  if (rows.some((row) => fold(row.name) === fold(name)))
    throw new RunError(`There is already a prompt named ${name}.`);
}

function requirePrompt(tx: Tx, id: string): Row {
  const [row] = tx
    .select()
    .from(savedPrompts)
    .where(eq(savedPrompts.id, id))
    .all();
  if (!row) throw new RunError('That prompt no longer exists');
  return row;
}

function requireProject(tx: Tx, id: string | null): void {
  if (id === null) return;
  const [row] = tx
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.id, id))
    .all();
  if (!row) throw new RunError('Project not found');
}
