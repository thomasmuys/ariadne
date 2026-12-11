import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MIGRATIONS_FOLDER } from './db/index.ts';

/**
 * A copy in `dir` of the migrations as they were before `tag`, so a test
 * can open a workspace an older build left and then migrate it.
 */
export function migrationsBefore(dir: string, tag: string): string {
  const folder = join(dir, 'drizzle');
  cpSync(MIGRATIONS_FOLDER, folder, { recursive: true });
  const journal = join(folder, 'meta', '_journal.json');
  const parsed = JSON.parse(readFileSync(journal, 'utf8')) as {
    entries: { tag: string }[];
  };
  const at = parsed.entries.findIndex((entry) => entry.tag === tag);
  if (at === -1) throw new Error(`No migration ${tag}`);
  parsed.entries = parsed.entries.slice(0, at);
  writeFileSync(journal, JSON.stringify(parsed));
  return folder;
}
