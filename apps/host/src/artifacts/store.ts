import {
  artifactTitle,
  MAX_ARTIFACT_HTML_CHARS,
  type Artifact,
  type ArtifactSummary,
} from '@ariadne/contracts';
import { desc, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { WorkspaceDb } from '../db/index.ts';
import { artifacts } from '../db/schema.ts';
import { RpcError } from '../rpc.ts';

/** Something about artifacts changed, for the server to tell clients. */
export type ArtifactChange =
  | { kind: 'changed'; artifact: ArtifactSummary }
  | { kind: 'deleted'; id: string };

type Row = typeof artifacts.$inferSelect;

const summary = (row: Row): ArtifactSummary => ({
  id: row.id,
  title: row.title,
  network: row.network,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

function checkSize(html: string): void {
  if (html.length > MAX_ARTIFACT_HTML_CHARS)
    throw new RpcError(
      'bad_request',
      `An artifact holds at most ${MAX_ARTIFACT_HTML_CHARS} characters of HTML`,
    );
}

/**
 * Artifacts: small HTML pages the AI made, kept as items of their own. The
 * store only keeps them; the app shows each in a sandbox of its own.
 */
export class ArtifactStore {
  readonly #db: WorkspaceDb;
  readonly #now: () => Date;
  readonly #listeners = new Set<(change: ArtifactChange) => void>();

  constructor(db: WorkspaceDb, now: () => Date = () => new Date()) {
    this.#db = db;
    this.#now = now;
  }

  /** Calls `listener` after every change. Returns an unsubscribe. */
  onChange(listener: (change: ArtifactChange) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Most recently changed first, without their HTML. */
  list(): ArtifactSummary[] {
    return this.#db
      .select()
      .from(artifacts)
      .orderBy(desc(artifacts.updatedAt))
      .all()
      .map(summary);
  }

  find(id: string): Artifact | undefined {
    return this.#db.select().from(artifacts).where(eq(artifacts.id, id)).get();
  }

  get(id: string): Artifact {
    const found = this.find(id);
    if (!found) throw new RpcError('bad_request', 'That artifact is gone');
    return found;
  }

  create({ title, html }: { title: string; html: string }): Artifact {
    checkSize(html);
    const now = this.#now().toISOString();
    const row: Row = {
      id: randomUUID(),
      title: artifactTitle(title),
      html,
      network: false,
      createdAt: now,
      updatedAt: now,
    };
    this.#db.insert(artifacts).values(row).run();
    this.#emit({ kind: 'changed', artifact: summary(row) });
    return row;
  }

  /**
   * Changes its title, its HTML or both. New HTML loses web access: the
   * user allowed the web for the code they saw, not for what replaces it.
   */
  update(id: string, fields: { title?: string; html?: string }): Artifact {
    const { title, html } = fields;
    if (html !== undefined) checkSize(html);
    const newCode = html !== undefined && html !== this.get(id).html;
    return this.#change(id, {
      ...(title === undefined ? {} : { title: artifactTitle(title) }),
      ...(html === undefined ? {} : { html }),
      ...(newCode ? { network: false } : {}),
    });
  }

  /** Gives it another title, kept as `artifactTitle` keeps it. */
  rename(id: string, title: string): ArtifactSummary {
    return summary(this.update(id, { title }));
  }

  /** Lets it reach the web, or takes that back. */
  setNetwork(id: string, network: boolean): ArtifactSummary {
    return summary(this.#change(id, { network }));
  }

  delete(id: string): boolean {
    const deleted =
      this.#db.delete(artifacts).where(eq(artifacts.id, id)).run().changes > 0;
    if (deleted) this.#emit({ kind: 'deleted', id });
    return deleted;
  }

  #change(
    id: string,
    fields: Partial<Pick<Row, 'title' | 'html' | 'network'>>,
  ): Artifact {
    const before = this.get(id);
    const row: Row = { ...before, ...fields, updatedAt: this.#next(before) };
    this.#db
      .update(artifacts)
      .set({ ...fields, updatedAt: row.updatedAt })
      .where(eq(artifacts.id, id))
      .run();
    this.#emit({ kind: 'changed', artifact: summary(row) });
    return row;
  }

  /**
   * A time after the artifact's last change, even within one millisecond:
   * frames load it again whenever `updatedAt` differs.
   */
  #next(before: Row): string {
    const now = this.#now().getTime();
    const last = Date.parse(before.updatedAt);
    return new Date(Math.max(now, last + 1)).toISOString();
  }

  #emit(change: ArtifactChange): void {
    for (const listener of this.#listeners) {
      try {
        listener(change);
      } catch (error) {
        console.error('[host] an artifact listener failed', error);
      }
    }
  }
}
