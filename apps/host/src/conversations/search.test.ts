import { MATCH_END, MATCH_START } from '@ariadne/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { ConversationSearch } from './search.ts';

let database: OpenedDatabase;
let search: ConversationSearch;

beforeEach(() => {
  database = openDatabase(':memory:');
  search = new ConversationSearch(database.db);
});
afterEach(() => database.close());

/** A conversation as the store keeps one, last active at `at`. */
function conversation(id: string, title: string, at: string): void {
  database.db.$client
    .prepare(
      `INSERT INTO conversations (id, title, created_at, updated_at)
       VALUES (?, ?, ?, ?)`,
    )
    .run(id, title, at, at);
}

function message(id: string, text: string): void {
  database.db.$client
    .prepare(
      `INSERT INTO conversation_messages (conversation_id, role, text, at)
       VALUES (?, 'user', ?, '2026-12-01T00:00:00.000Z')`,
    )
    .run(id, text);
}

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const ids = (query: string, span: object = {}) =>
  search.search({ query, limit: 10, ...span }).map((hit) => hit.id);

describe('ConversationSearch', () => {
  it('finds a conversation by words across its messages, title matches first', () => {
    conversation(A, 'Cave level ideas', '2026-12-01T10:00:00.000Z');
    conversation(B, 'Shopping', '2026-12-05T10:00:00.000Z');
    message(A, 'How deep should the cave go?');
    message(B, 'We need rope for the cave trip.');
    message(B, 'And a lamp, of course.');
    expect(ids('cave')).toEqual([A, B]);
    // Words from two messages of one conversation count together.
    expect(ids('rope lamp')).toEqual([B]);
    expect(ids('CAVE déep')).toEqual([A]);
    const [hit] = search.search({ query: 'lamp', limit: 5 });
    expect(hit).toMatchObject({ id: B, title: 'Shopping' });
    expect(hit?.snippet).toContain(`${MATCH_START}lamp${MATCH_END}`);
  });

  it('keeps to a span and lists the latest without words', () => {
    conversation(A, 'Early plan', '2026-12-01T10:00:00.000Z');
    conversation(B, 'Late plan', '2026-12-05T10:00:00.000Z');
    expect(ids('plan', { after: '2026-12-03T00:00:00Z' })).toEqual([B]);
    expect(ids('plan', { before: '2026-12-03T00:00:00Z' })).toEqual([A]);
    expect(ids('')).toEqual([B, A]);
    expect(ids('', { before: '2026-12-01T10:00:00.000Z' })).toEqual([]);
    expect(ids('"*')).toEqual([]);
  });

  it('follows renames and forgets deleted conversations', () => {
    conversation(A, 'Untitled', '2026-12-01T10:00:00.000Z');
    message(A, 'Something about looms');
    database.db.$client
      .prepare('UPDATE conversations SET title = ? WHERE id = ?')
      .run('Weaving', A);
    expect(ids('weaving')).toEqual([A]);
    database.db.$client
      .prepare('DELETE FROM conversations WHERE id = ?')
      .run(A);
    expect(ids('looms')).toEqual([]);
  });
});
