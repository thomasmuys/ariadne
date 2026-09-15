import { randomUUID } from 'node:crypto';
import {
  closeSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import Database from 'better-sqlite3';

export interface SqliteFixture {
  readonly root: string;
  readonly databasePath: string;
  readonly resourcesDirectory: string;
  open(options?: { readonly?: boolean }): Database.Database;
  /** Close every tracked connection before reopening the same existing file. */
  restart(): Database.Database;
  close(): void;
  /** Failed tests retain closed files and diagnostics; passing tests remove owned files. */
  finish(failed?: boolean): void;
}

function rejectLinks(path: string): void {
  const stat = lstatSync(path);
  if (stat.isSymbolicLink())
    throw new Error(`Fixture contains a link: ${path}`);
  if (stat.isDirectory()) {
    for (const name of readdirSync(path)) rejectLinks(join(path, name));
  } else if (!stat.isFile()) {
    throw new Error(`Fixture contains a non-regular file: ${path}`);
  }
}

/** Owns only a newly created OS-temporary directory; accepts no existing workspace path. */
export function createSqliteFixture(): SqliteFixture {
  const temporaryRoot = realpathSync(tmpdir());
  const root = mkdtempSync(join(temporaryRoot, 'ariadne-sqlite-test-'));
  const identity = lstatSync(root);
  const token = randomUUID();
  const marker = join(root, '.fixture-owner');
  const databasePath = join(root, 'integration.sqlite');
  const resourcesDirectory = join(root, 'resources');
  const connections = new Set<Database.Database>();
  let finished = false;

  function assertOwned(): void {
    const stat = lstatSync(root);
    if (
      dirname(root) !== temporaryRoot ||
      stat.isSymbolicLink() ||
      realpathSync(root) !== root ||
      stat.dev !== identity.dev ||
      stat.ino !== identity.ino ||
      lstatSync(marker).isSymbolicLink() ||
      readFileSync(marker, 'utf8') !== token
    ) {
      throw new Error(`Refusing unowned fixture path: ${root}`);
    }
    rejectLinks(root);
  }

  function close(): void {
    const errors: unknown[] = [];
    for (const connection of connections) {
      try {
        if (connection.open) connection.close();
        connections.delete(connection);
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length)
      throw new AggregateError(errors, `Cannot close fixture: ${root}`, {
        cause: errors[0],
      });
  }

  function open(options: { readonly?: boolean } = {}): Database.Database {
    if (finished) throw new Error('Fixture has finished');
    assertOwned();
    const connection = new Database(databasePath, {
      fileMustExist: true,
      readonly: options.readonly ?? false,
      timeout: 0,
    });
    connections.add(connection);
    try {
      connection.pragma('foreign_keys = ON');
    } catch (error) {
      try {
        connection.close();
        connections.delete(connection);
      } catch (closeError) {
        throw new AggregateError(
          [error, closeError],
          `Cannot initialize fixture connection: ${root}`,
          { cause: closeError },
        );
      }
      throw error;
    }
    return connection;
  }

  // Setup errors retain the newly owned directory for diagnosis; no existing data is touched.
  writeFileSync(marker, token, { flag: 'wx' });
  mkdirSync(resourcesDirectory);
  closeSync(openSync(databasePath, 'wx'));
  return {
    root,
    databasePath,
    resourcesDirectory,
    open,
    close,
    restart() {
      close();
      return open();
    },
    finish(failed = false) {
      if (finished) return;
      close(); // Never delete files if even one tracked handle failed to close.
      assertOwned();
      if (failed) {
        writeFileSync(
          join(root, 'failure.json'),
          JSON.stringify(
            { status: 'failed', databasePath, resourcesDirectory },
            null,
            2,
          ) + '\n',
          { flag: 'wx' },
        );
      } else {
        rmSync(root, { recursive: true });
      }
      finished = true;
    },
  };
}
