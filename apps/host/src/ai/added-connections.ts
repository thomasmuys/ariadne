import {
  MAX_ADDED_CONNECTIONS,
  type AddedConnection,
  type AddedConnectionId,
  type FolderHarness,
} from '@ariadne/contracts';
import { eq } from 'drizzle-orm';
import { randomBytes } from 'node:crypto';
import { mkdir, rm, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { aiConnections } from '../db/connections-schema.ts';
import type { WorkspaceDb } from '../db/index.ts';
import { RpcError } from '../rpc.ts';

/**
 * The connections the user added: each a tool, a name and a sign-in folder,
 * kept in `ai_connections`. A folder Ariadne makes lives in its data folder
 * (`connections/<id>`), readable by the user only; a folder the user points
 * at is theirs and is never deleted.
 */

/** Longest a check of a folder the user typed may take (a network share). */
const FOLDER_CHECK_MS = 5_000;

type Row = typeof aiConnections.$inferSelect;

export class AddedConnections {
  readonly #db: WorkspaceDb;
  readonly #dataFolder: string | undefined;
  readonly #now: () => Date;

  constructor({
    db,
    dataFolder,
    now = () => new Date(),
  }: {
    db: WorkspaceDb;
    /** Where Ariadne makes sign-in folders; none for a workspace in memory. */
    dataFolder: string | undefined;
    now?: () => Date;
  }) {
    this.#db = db;
    this.#dataFolder = dataFolder;
    this.#now = now;
  }

  /** Every added connection, oldest first. */
  list(): AddedConnection[] {
    return this.#db
      .select()
      .from(aiConnections)
      .orderBy(aiConnections.createdAt, aiConnections.id)
      .all()
      .flatMap((row) => {
        const connection = this.#connection(row);
        return connection ? [connection] : [];
      });
  }

  /** One added connection; undefined once it is removed. */
  find(id: string): AddedConnection | undefined {
    const row = this.#db
      .select()
      .from(aiConnections)
      .where(eq(aiConnections.id, id))
      .get();
    return row && this.#connection(row);
  }

  /**
   * Adds a connection for `harness`. Without `folder`, makes a sign-in
   * folder in the data folder; with one, checks that it is a folder.
   */
  async add({
    harness,
    name,
    folder,
  }: {
    harness: FolderHarness;
    name: string;
    folder?: string | undefined;
  }): Promise<AddedConnection> {
    if (this.list().length >= MAX_ADDED_CONNECTIONS)
      throw new RpcError(
        'bad_request',
        `Ariadne keeps at most ${MAX_ADDED_CONNECTIONS} added connections. Remove one first.`,
      );
    const id: AddedConnectionId = `${harness}-${randomBytes(4).toString('hex')}`;
    const given = folder === undefined ? undefined : await checkFolder(folder);
    if (
      given !== undefined &&
      this.list().some(
        (other) => other.harness === harness && other.folder === given,
      )
    )
      throw new RpcError(
        'bad_request',
        'Another connection already uses that folder.',
      );
    if (given === undefined)
      await mkdir(this.#ownFolder(id), { recursive: true, mode: 0o700 });
    this.#db
      .insert(aiConnections)
      .values({
        id,
        harness,
        name,
        folder: given ?? null,
        createdAt: this.#now().toISOString(),
      })
      .run();
    return this.#require(id);
  }

  rename(id: AddedConnectionId, name: string): void {
    this.#require(id);
    if (!name)
      throw new RpcError('bad_request', 'An added connection needs a name.');
    this.#db
      .update(aiConnections)
      .set({ name })
      .where(eq(aiConnections.id, id))
      .run();
  }

  /**
   * Removes a connection. A folder Ariadne made is deleted, after
   * `beforeDelete` (which signs the tool out there); the record goes last,
   * so a removal that fails half way can run again.
   */
  async remove(
    id: AddedConnectionId,
    beforeDelete: (connection: AddedConnection) => Promise<void>,
  ): Promise<void> {
    const connection = this.#require(id);
    if (connection.own) {
      await beforeDelete(connection);
      await rm(connection.folder, { recursive: true, force: true });
    }
    this.#db.delete(aiConnections).where(eq(aiConnections.id, id)).run();
  }

  #require(id: string): AddedConnection {
    const found = this.find(id);
    if (!found)
      throw new RpcError('bad_request', 'That connection was removed.');
    return found;
  }

  #ownFolder(id: string): string {
    if (this.#dataFolder === undefined)
      throw new RpcError(
        'bad_request',
        'This workspace has no data folder to keep a sign-in in. Choose a folder instead.',
      );
    return join(this.#dataFolder, 'connections', id);
  }

  /** A row as a connection; undefined for one this build can't read. */
  #connection(row: Row): AddedConnection | undefined {
    const id = row.id as AddedConnectionId;
    if (row.folder !== null)
      return {
        id,
        harness: row.harness,
        name: row.name,
        folder: row.folder,
        own: false,
      };
    if (this.#dataFolder === undefined) return undefined;
    return {
      id,
      harness: row.harness,
      name: row.name,
      folder: this.#ownFolder(id),
      own: true,
    };
  }
}

/**
 * The folder the user typed, as an absolute path (`~` is their home), once
 * it is known to be a folder. Checked in the background with a time limit:
 * a network share that is gone can take long to answer.
 */
async function checkFolder(typed: string): Promise<string> {
  const text = typed.trim();
  const expanded =
    text === '~' || text.startsWith('~/') || text.startsWith('~\\')
      ? join(homedir(), text.slice(1))
      : text;
  if (!isAbsolute(expanded))
    throw new RpcError(
      'bad_request',
      'Give the folder’s full path, such as ~/.claude-work.',
    );
  const path = resolve(expanded);
  let timer: NodeJS.Timeout | undefined;
  const isFolder = await Promise.race([
    stat(path).then(
      (info) => info.isDirectory(),
      () => false,
    ),
    new Promise<boolean>((done) => {
      timer = setTimeout(() => done(false), FOLDER_CHECK_MS);
    }),
  ]).finally(() => clearTimeout(timer));
  if (!isFolder)
    throw new RpcError('bad_request', `There is no folder at ${path}.`);
  return path;
}
