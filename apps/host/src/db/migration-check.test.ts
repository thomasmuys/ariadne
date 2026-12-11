import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MIGRATIONS_FOLDER } from './index.ts';
import { checkMigrations, folderProblems } from './migration-check.ts';

interface Journal {
  entries: { idx: number; when: number; tag: string }[];
}

/** A migration that changed the schema files (calendars-schema.ts). */
const SCHEMA_MIGRATION = '0083_event_details';

let dir: string;
let folder: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'migration-check-'));
  folder = join(dir, 'drizzle');
  cpSync(MIGRATIONS_FOLDER, folder, { recursive: true });
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const journalFile = () => join(folder, 'meta', '_journal.json');
const readJournal = () =>
  JSON.parse(readFileSync(journalFile(), 'utf8')) as Journal;
const writeJournal = (journal: Journal) => {
  writeFileSync(journalFile(), JSON.stringify(journal));
};
const snapshotFile = (number: number) =>
  join(folder, 'meta', `${String(number).padStart(4, '0')}_snapshot.json`);
const last = (journal: Journal) => {
  const entry = journal.entries.at(-1);
  if (!entry) throw new Error('No migrations');
  return entry;
};

/** Adds a migration the way a branch would that generated from `parent`. */
function addMigration(name: string, parent: number, when?: number) {
  const journal = readJournal();
  const idx = journal.entries.length;
  const tag = `${String(idx).padStart(4, '0')}_${name}`;
  const snapshot = JSON.parse(readFileSync(snapshotFile(parent), 'utf8')) as {
    id: string;
  };
  writeFileSync(
    snapshotFile(idx),
    JSON.stringify({
      ...snapshot,
      id: crypto.randomUUID(),
      prevId: snapshot.id,
    }),
  );
  writeFileSync(join(folder, `${tag}.sql`), 'SELECT 1;');
  journal.entries.push({
    idx,
    when: when ?? last(journal).when + 1,
    tag,
  });
  writeJournal(journal);
  return tag;
}

describe('checkMigrations', () => {
  it('fails a schema change that has no migration, naming the schema file', async () => {
    // Drop the migrations from SCHEMA_MIGRATION on: the schema files still
    // have what they added.
    const journal = readJournal();
    const at = journal.entries.findIndex(
      (entry) => entry.tag === SCHEMA_MIGRATION,
    );
    expect(at).toBeGreaterThan(0);
    for (const [number, entry] of journal.entries.entries()) {
      if (number < at) continue;
      rmSync(join(folder, `${entry.tag}.sql`));
      rmSync(snapshotFile(number));
    }
    journal.entries = journal.entries.slice(0, at);
    writeJournal(journal);

    const problems = await checkMigrations(folder);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('would write a new migration');
    expect(problems[0]).toContain('src/db/calendars-schema.ts');
    expect(problems[0]).toContain('pnpm --filter @ariadne/host db:generate');
  });

  it('fails a snapshot edited by hand', async () => {
    const number = readJournal().entries.length - 1;
    const snapshot = JSON.parse(readFileSync(snapshotFile(number), 'utf8')) as {
      tables: Record<string, { columns: Record<string, unknown> }>;
    };
    const table = snapshot.tables.calendar_events;
    if (!table) throw new Error('No calendar_events in the last snapshot');
    delete table.columns.description;
    writeFileSync(snapshotFile(number), JSON.stringify(snapshot));

    const problems = await checkMigrations(folder);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('edited by hand');
    expect(problems[0]).toContain('`description`');
  });

  it('fails two migrations generated from the same parent', async () => {
    const parent = readJournal().entries.length - 2;
    addMigration('from_the_same_parent', parent);

    const problems = await checkMigrations(folder);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("don't form one chain");
    expect(problems[0]).toContain('db:generate');
  });
});

describe('folderProblems', () => {
  it('finds nothing wrong with the repository', () => {
    expect(folderProblems(MIGRATIONS_FOLDER)).toEqual([]);
  });

  it('fails two migrations with the same number', () => {
    const { tag } = last(readJournal());
    const number = tag.slice(0, 4);
    writeFileSync(join(folder, `${number}_another_branch.sql`), 'SELECT 1;');

    const problems = folderProblems(folder);
    expect(problems.join('\n')).toContain(
      `share the number ${number}: another branch took it first`,
    );
    expect(problems.join('\n')).toContain(
      `${number}_another_branch.sql is not in meta/_journal.json`,
    );
  });

  it('fails a skipped number', () => {
    const tag = addMigration('next', readJournal().entries.length - 1);
    const journal = readJournal();
    const entry = last(journal);
    const skipped = `${String(entry.idx + 1).padStart(4, '0')}_next`;
    rmSync(join(folder, `${tag}.sql`));
    writeFileSync(join(folder, `${skipped}.sql`), 'SELECT 1;');
    entry.tag = skipped;
    writeJournal(journal);

    expect(folderProblems(folder).join('\n')).toContain(
      `lists ${skipped} (idx ${entry.idx}) where migration ${tag.slice(0, 4)} belongs`,
    );
  });

  it('fails a migration file missing from the journal', () => {
    const journal = readJournal();
    const { tag } = last(journal);
    journal.entries.pop();
    writeJournal(journal);

    expect(folderProblems(folder).join('\n')).toContain(
      `${tag}.sql is not in meta/_journal.json`,
    );
  });

  it('fails a journal entry without its file or snapshot', () => {
    const tag = addMigration('lost', readJournal().entries.length - 1);
    rmSync(join(folder, `${tag}.sql`));
    rmSync(snapshotFile(last(readJournal()).idx));

    const problems = folderProblems(folder).join('\n');
    expect(problems).toContain(`${tag}.sql is missing`);
    expect(problems).toContain(`Migration ${tag} has no snapshot`);
  });

  it('fails a migration dated before the one it follows', () => {
    const previous = last(readJournal());
    const tag = addMigration(
      'rebased',
      readJournal().entries.length - 1,
      previous.when - 1,
    );

    expect(folderProblems(folder).join('\n')).toContain(
      `Migration ${tag} is dated before ${previous.tag}`,
    );
  });
});
