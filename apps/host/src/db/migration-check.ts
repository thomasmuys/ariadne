import { execFile } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * Checks that the migrations in `apps/host/drizzle` and the schema files
 * agree, so a build never ships tables that differ from what its code
 * expects (#956). `pnpm check` runs it:
 *
 *   node apps/host/src/db/migration-check.ts
 *
 * - The folder: numbers run 0000, 0001, … with none taken twice or
 *   skipped, every SQL file is in `meta/_journal.json` with a snapshot, and
 *   the journal's times only go up (the migrator skips a migration older
 *   than the last one a workspace ran, without a word).
 * - `drizzle-kit check`: the snapshots form one chain, which two threads
 *   that both generated from the same parent break.
 * - `drizzle-kit generate` into a scratch copy makes nothing: a schema
 *   change without its migration, or a snapshot edited by hand, makes one.
 */

const HOST_DIR = join(import.meta.dirname, '..', '..');
const MIGRATIONS_FOLDER = join(HOST_DIR, 'drizzle');
const DRIZZLE_KIT = join(HOST_DIR, 'node_modules', 'drizzle-kit', 'bin.cjs');
const CONFIG = join(HOST_DIR, 'drizzle.config.ts');
const SCHEMA_DIR = import.meta.dirname;

const GENERATE = 'pnpm --filter @ariadne/host db:generate';
const NOTHING_TO_MIGRATE = 'No schema changes, nothing to migrate';
/** How much of drizzle-kit's output a problem quotes. */
const MAX_OUTPUT_CHARS = 4_000;

interface JournalEntry {
  idx: number;
  when: number;
  tag: string;
}

const NUMBERED = /^(\d{4})_[\w-]+\.sql$/;

/** What is wrong with the folder's files and journal, each with its fix. */
export function folderProblems(folder: string): string[] {
  const journalFile = join(folder, 'meta', '_journal.json');
  if (!existsSync(journalFile)) return [`${journalFile} is missing.`];
  const entries = (
    JSON.parse(readFileSync(journalFile, 'utf8')) as {
      entries: JournalEntry[];
    }
  ).entries;
  const problems: string[] = [];

  const byNumber = new Map<string, string[]>();
  for (const name of readdirSync(folder)) {
    if (!name.endsWith('.sql')) continue;
    const number = NUMBERED.exec(name)?.[1];
    if (number === undefined) {
      problems.push(
        `${name} is not named like the others (0001_name.sql). Delete it and run \`${GENERATE}\`.`,
      );
      continue;
    }
    byNumber.set(number, [...(byNumber.get(number) ?? []), name]);
  }
  for (const [number, names] of byNumber) {
    if (names.length > 1)
      problems.push(
        `Migrations ${names.join(' and ')} share the number ${number}: another branch took it first. Keep main's: take its meta/_journal.json and snapshots, delete your SQL file and snapshot, and run \`${GENERATE}\` again.`,
      );
  }

  const tags = new Set(entries.map((entry) => entry.tag));
  for (const names of byNumber.values())
    for (const name of names)
      if (!tags.has(name.slice(0, -'.sql'.length)))
        problems.push(
          `${name} is not in meta/_journal.json, so no workspace would run it. Delete it and run \`${GENERATE}\`.`,
        );

  entries.forEach((entry, at) => {
    problems.push(...entryProblems(folder, entry, at, entries[at - 1]));
  });
  return problems;
}

function entryProblems(
  folder: string,
  entry: JournalEntry,
  at: number,
  before: JournalEntry | undefined,
): string[] {
  const problems: string[] = [];
  const number = String(at).padStart(4, '0');
  const fix = `Take main's meta/_journal.json and snapshots, delete your own migration and run \`${GENERATE}\` again.`;
  if (entry.idx !== at || !entry.tag.startsWith(`${number}_`))
    problems.push(
      `meta/_journal.json lists ${entry.tag} (idx ${entry.idx}) where migration ${number} belongs: a number is skipped or taken twice. ${fix}`,
    );
  if (!existsSync(join(folder, `${entry.tag}.sql`)))
    problems.push(
      `meta/_journal.json lists ${entry.tag}, but ${entry.tag}.sql is missing. ${fix}`,
    );
  if (!existsSync(join(folder, 'meta', `${number}_snapshot.json`)))
    problems.push(
      `Migration ${entry.tag} has no snapshot (meta/${number}_snapshot.json). ${fix}`,
    );
  if (before !== undefined && entry.when <= before.when)
    problems.push(
      `Migration ${entry.tag} is dated before ${before.tag} in meta/_journal.json, so a workspace that ran ${before.tag} would skip it. ${fix}`,
    );
  return problems;
}

interface Run {
  ok: boolean;
  output: string;
}

function drizzleKit(command: string, cwd: string, config: string) {
  return new Promise<Run>((resolve) => {
    execFile(
      process.execPath,
      [DRIZZLE_KIT, command, '--config', config],
      { cwd, env: { ...process.env, NO_COLOR: '1' } },
      (error, stdout, stderr) => {
        const output = `${stdout}${stderr}`.trim();
        resolve({ ok: error === null, output });
      },
    );
  });
}

function quote(output: string): string {
  const cut = output.length > MAX_OUTPUT_CHARS;
  const text = cut ? output.slice(-MAX_OUTPUT_CHARS) : output;
  return text
    .split('\n')
    .map((line) => `    ${line}`)
    .join('\n');
}

/** The schema files that declare the tables a migration names. */
function schemaFilesFor(sql: string): string[] {
  const tables = new Set(
    [...sql.matchAll(/(?:TABLE|ON)\s+`([^`]{1,200})`/g)].map(
      (match) => match[1] ?? '',
    ),
  );
  const files = readdirSync(SCHEMA_DIR).filter(
    (name) => name.endsWith('.ts') && !name.endsWith('.test.ts'),
  );
  return files.filter((name) => {
    const text = readFileSync(join(SCHEMA_DIR, name), 'utf8').replace(
      /\s+/g,
      '',
    );
    return [...tables].some((table) => text.includes(`sqliteTable('${table}'`));
  });
}

/** What `drizzle-kit generate` wrote into `folder` beyond `before`. */
function generatedProblem(folder: string, before: Set<string>): string {
  const made = readdirSync(folder).filter(
    (name) => name.endsWith('.sql') && !before.has(name),
  );
  const sql = made
    .map((name) => readFileSync(join(folder, name), 'utf8'))
    .join('\n');
  const files = schemaFilesFor(sql);
  const where = files.length
    ? ` Changed: ${files.map((name) => `src/db/${name}`).join(', ')}.`
    : '';
  return `The schema files and the migrations disagree: \`drizzle-kit generate\` would write a new migration.${where} If you changed the schema, run \`${GENERATE}\` and commit the migration; if a snapshot in meta/ was edited by hand, take main's back. It would write:\n${quote(sql)}`;
}

/**
 * Everything that is wrong with `folder` (the repository's migrations
 * unless given), each with what to run; empty when it all agrees.
 */
export async function checkMigrations(
  folder: string = MIGRATIONS_FOLDER,
): Promise<string[]> {
  const problems = folderProblems(folder);
  // drizzle-kit reads a broken folder in ways that only add noise.
  if (problems.length) return problems;

  const scratch = mkdtempSync(join(tmpdir(), 'ariadne-migrations-'));
  try {
    const copy = join(scratch, 'drizzle');
    cpSync(folder, copy, { recursive: true });
    // drizzle-kit reads `out` relative to where it runs and the schema
    // relative to the host, so it runs in the host with a path from there.
    const out = relative(HOST_DIR, copy).replaceAll('\\', '/');
    if (isAbsolute(out)) return [`Can't reach ${copy} from ${HOST_DIR}.`];
    const config = join(scratch, 'drizzle.config.ts');
    writeFileSync(
      config,
      `import base from ${JSON.stringify(pathToFileURL(CONFIG).href)};\nexport default { ...base, out: ${JSON.stringify(out)} };\n`,
    );

    const check = await drizzleKit('check', HOST_DIR, config);
    if (!check.ok)
      return [
        `\`drizzle-kit check\` found snapshots that don't form one chain, as when two branches each added a migration. Take main's meta/_journal.json and snapshots, delete your own migration and run \`${GENERATE}\` again. It said:\n${quote(check.output)}`,
      ];

    const before = new Set(readdirSync(copy));
    const generate = await drizzleKit('generate', HOST_DIR, config);
    if (generate.output.includes(NOTHING_TO_MIGRATE)) return [];
    if (readdirSync(copy).some((name) => !before.has(name)))
      return [generatedProblem(copy, before)];
    return [
      `\`drizzle-kit generate\` could not compare the schema files with the migrations. Run \`${GENERATE}\` and read what it asks. It said:\n${quote(generate.output)}`,
    ];
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const started = Date.now();
  const problems = await checkMigrations();
  for (const problem of problems) console.error(`✗ ${problem}\n`);
  if (problems.length) process.exitCode = 1;
  else
    console.log(
      `The schema and the migrations agree (${((Date.now() - started) / 1000).toFixed(1)} s).`,
    );
}
