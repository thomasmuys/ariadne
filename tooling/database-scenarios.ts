import type Database from 'better-sqlite3';

/** Synchronous SQLite transaction, including nested savepoint behavior from the driver. */
export function inTransaction<T>(
  database: Database.Database,
  action: () => T,
): T {
  return database
    .transaction(() => {
      const result = action();
      if (
        result !== null &&
        (typeof result === 'object' || typeof result === 'function') &&
        'then' in result
      ) {
        throw new Error(
          'SQLite fixture transactions require synchronous callbacks',
        );
      }
      return result;
    })
    .immediate();
}

export class InjectedFailure extends Error {
  constructor(readonly checkpoint: string) {
    super(`Injected failure at ${checkpoint}`);
    this.name = 'InjectedFailure';
  }
}

/** Named, repeatable failure seam. Tests must also assert hits to prove the seam was reached. */
export function failureAt(checkpoint: string) {
  let hits = 0;
  return {
    get hits() {
      return hits;
    },
    reach: (name: string): void => {
      if (name === checkpoint) {
        hits += 1;
        throw new InjectedFailure(checkpoint);
      }
    },
  };
}

/** Deterministically retain a revision, commit a competing write, then attempt the stale write. */
export function withStaleSnapshot<T, R>(
  read: () => T,
  commitCompetingWrite: () => void,
  attempt: (snapshot: T) => R,
): R {
  const snapshot = read();
  commitCompetingWrite();
  return attempt(snapshot);
}
