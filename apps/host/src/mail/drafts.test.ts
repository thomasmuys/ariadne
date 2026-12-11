import { MAX_MAIL_DRAFTS } from '@ariadne/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { MailDrafts } from './drafts.ts';

const fields = {
  to: 'ann@example.com',
  cc: '',
  bcc: '',
  subject: 'Hi',
  text: 'Hello',
};

let database: OpenedDatabase;
let clock: number;
let changes: number;
let drafts: MailDrafts;

beforeEach(() => {
  database = openDatabase(':memory:');
  clock = Date.parse('2026-12-11T10:00:00Z');
  changes = 0;
  drafts = new MailDrafts({
    db: database.db,
    changed: () => (changes += 1),
    now: () => new Date((clock += 1000)),
  });
});

afterEach(() => database.close());

describe('MailDrafts', () => {
  it('keeps drafts newest first, and who wrote one first stays after an edit', () => {
    const agent = drafts.save(fields, { writtenBy: 'Claude Code' });
    const own = drafts.save({ ...fields, subject: 'Mine' });
    expect(drafts.list().map((d) => d.subject)).toEqual(['Mine', 'Hi']);
    expect(own.writtenBy).toBeNull();

    const edited = drafts.save(
      { ...fields, text: 'Hello again' },
      { id: agent.id },
    );
    expect(edited).toMatchObject({
      writtenBy: 'Claude Code',
      text: 'Hello again',
    });
    expect(drafts.list()[0]?.id).toBe(agent.id);
    expect(changes).toBe(3);
  });

  it('deletes a draft once, and keeps it again when the user goes on writing it', () => {
    const draft = drafts.save(fields);
    expect(drafts.delete(draft.id)).toBe(true);
    expect(drafts.delete(draft.id)).toBe(false);
    expect(changes).toBe(2);
    drafts.save({ ...fields, text: 'Still here' }, { id: draft.id });
    expect(drafts.list()).toMatchObject([{ id: draft.id, text: 'Still here' }]);
  });

  it('keeps at most so many drafts', () => {
    for (let i = 0; i < MAX_MAIL_DRAFTS; i += 1) drafts.save(fields);
    expect(() => drafts.save(fields)).toThrow(/at most/);
    expect(drafts.list()).toHaveLength(MAX_MAIL_DRAFTS);
  });
});
