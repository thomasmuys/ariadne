import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MIGRATIONS_FOLDER, openDatabase } from '../db/index.ts';
import { ConversationStore } from './store.ts';

const PAGE = '7f0c4a52-3b1e-4a8e-9d55-2f3c9a1b6e01';
const TASK = '1b2c3d4e-5f60-4718-9a2b-3c4d5e6f7a8b';
const AT = '2026-12-10T09:00:00.000Z';

let dir: string;

afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** The migrations as they were before reply changes. */
function migrationsBefore(tag: string): string {
  const folder = join(dir, 'drizzle');
  cpSync(MIGRATIONS_FOLDER, folder, { recursive: true });
  const journal = join(folder, 'meta', '_journal.json');
  const parsed = JSON.parse(readFileSync(journal, 'utf8')) as {
    entries: { tag: string }[];
  };
  const at = parsed.entries.findIndex((entry) => entry.tag === tag);
  parsed.entries = parsed.entries.slice(0, at);
  writeFileSync(journal, JSON.stringify(parsed));
  return folder;
}

describe('the reply changes migration', () => {
  it('turns what replies created into changes they can undo', () => {
    dir = mkdtempSync(join(tmpdir(), 'ariadne-store-'));
    const file = join(dir, 'workspace.db');
    const old = openDatabase(file, {
      migrationsFolder: migrationsBefore('0023_reply_changes'),
    });
    const sqlite = old.db.$client;
    sqlite
      .prepare('insert into conversations values (?, ?, ?, ?)')
      .run('c1', 'Plans', AT, AT);
    const insert = sqlite.prepare(
      'insert into conversation_messages (conversation_id, role, text, created, at) values (?, ?, ?, ?, ?)',
    );
    insert.run('c1', 'user', 'Plan it', '[]', AT);
    insert.run(
      'c1',
      'assistant',
      'Made them',
      JSON.stringify([
        { kind: 'page', id: PAGE, title: 'Week plan' },
        { kind: 'task', id: TASK, title: 'T-1 Book flights' },
      ]),
      AT,
    );
    insert.run('c1', 'assistant', 'Broken', 'not json', AT);
    old.close();

    const opened = openDatabase(file);
    const store = new ConversationStore(opened.db, () => new Date(AT));
    const messages = store.messages('c1');
    expect(messages.map((m) => m.changes)).toEqual([
      [],
      [
        {
          id: 1,
          kind: 'page-created',
          ref: { kind: 'page', id: PAGE, title: 'Week plan' },
          summary: 'Created',
          undone: false,
        },
        {
          id: 2,
          kind: 'task-created',
          ref: { kind: 'task', id: TASK, title: 'T-1 Book flights' },
          summary: 'Created',
          undone: false,
        },
      ],
      [],
    ]);
    expect(store.change(2)).toMatchObject({
      targetId: TASK,
      undo: { kind: 'task-created' },
    });
    opened.close();
  });
});
