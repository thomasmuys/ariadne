import { MATCH_END, MATCH_START, type MailSummary } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { markWords, searchMail } from './search.ts';

const mark = (text: string) =>
  text.replaceAll('[', MATCH_START).replaceAll(']', MATCH_END);

let next = 1;
function message(fields: Partial<MailSummary>): MailSummary {
  return {
    id: next++,
    from: { name: 'Ann Lee', address: 'ann.lee@example.com' },
    subject: 'Hello',
    date: '2026-12-10T08:00:00.000Z',
    seen: false,
    triage: null,
    summary: null,
    replied: false,
    messageId: null,
    folder: 'inbox',
    ...fields,
  };
}

const noText = () => undefined;

describe('searchMail', () => {
  it('finds a sender by the start of their name or address', () => {
    const ann = message({});
    const bob = message({ from: { name: '', address: 'bob@annex.org' } });
    expect(
      searchMail([ann, bob], { query: 'lee', limit: 5 }, { text: noText }),
    ).toEqual([
      {
        id: ann.id,
        folder: 'inbox',
        from: ann.from,
        subject: 'Hello',
        date: ann.date,
        seen: false,
        snippet: mark('Ann [Lee]'),
        place: null,
      },
    ]);
    // "ann" starts a word of both addresses, but not "x".
    expect(
      searchMail([ann, bob], { query: 'ann', limit: 5 }, { text: noText }),
    ).toHaveLength(2);
    expect(
      searchMail([ann, bob], { query: 'nnex', limit: 5 }, { text: noText }),
    ).toEqual([]);
  });

  it('ignores accents both ways', () => {
    const lea = message({ from: { name: 'Léa Martin', address: 'lm@x.org' } });
    expect(
      searchMail([lea], { query: 'lea', limit: 5 }, { text: noText })[0]
        ?.snippet,
    ).toBe(mark('[Léa] Martin'));
    expect(
      searchMail([lea], { query: 'LÉA', limit: 5 }, { text: noText }),
    ).toHaveLength(1);
    const decomposed = message({ subject: 'Cafe\u0301 menu' });
    expect(
      searchMail([decomposed], { query: 'café', limit: 5 }, { text: noText }),
    ).toHaveLength(1);
  });

  it('needs every word, across subject and sender', () => {
    const invoice = message({ subject: 'Invoice for December' });
    const other = message({ subject: 'December plans' });
    const hits = searchMail(
      [invoice, other],
      { query: 'ann invoice', limit: 5 },
      { text: noText },
    );
    expect(hits.map((hit) => hit.id)).toEqual([invoice.id]);
  });

  it('lists header matches before text matches, each newest first', () => {
    const byText = message({ summary: 'About the budget review' });
    const newer = message({ subject: 'Budget' });
    const older = message({ subject: 'Budget draft' });
    const hits = searchMail(
      [byText, newer, older],
      { query: 'budget', limit: 5 },
      { text: noText },
    );
    expect(hits.map((hit) => hit.id)).toEqual([newer.id, older.id, byText.id]);
    expect(hits[2]?.snippet).toBe(mark('Ann Lee: About the [budget] review'));
  });

  it('reads kept body text, around the first match', () => {
    const opened = message({});
    const body = `${'word '.repeat(30)}the parcel arrives friday ${'more '.repeat(30)}`;
    const [hit] = searchMail(
      [opened],
      { query: 'parcel', limit: 5 },
      {
        text: (id) => (id === opened.id ? body : undefined),
      },
    );
    expect(hit?.snippet.startsWith('Ann Lee: …')).toBe(true);
    expect(hit?.snippet.endsWith('…')).toBe(true);
    expect(hit?.snippet).toContain(mark('[parcel]'));
    expect(hit?.snippet.length).toBeLessThan(120);
  });

  it('prefers the Inbox even beyond the limit and searches every copy’s text', () => {
    const messageId = '<a@example.com>';
    const archive = message({ folder: 'folder:1', messageId });
    const inbox = message({ messageId, seen: true });
    const messages = [archive, message({}), inbox];
    const text = (id: number) => (id === archive.id ? 'parcel' : undefined);
    for (const query of ['hello', '', 'parcel']) {
      const hits = searchMail(messages, { query, limit: 1 }, { text });
      expect(hits).toMatchObject([
        { id: inbox.id, folder: 'inbox', seen: true },
      ]);
    }
  });

  it('counts copies outside the Inbox once toward the text limit', () => {
    const fields = { messageId: '<a@example.com>', summary: 'parcel' };
    const first = message({ ...fields, folder: 'folder:1' });
    const copy = message({ ...fields, folder: 'folder:2' });
    const other = message({ summary: 'parcel' });
    const hits = searchMail(
      [first, copy, other],
      { query: 'parcel', limit: 2 },
      { text: noText },
    );
    expect(hits.map((hit) => hit.id)).toEqual([first.id, other.id]);
  });

  it('stops at the limit and ignores text that has no word', () => {
    const many = Array.from({ length: 10 }, () => message({}));
    expect(
      searchMail(many, { query: 'hello', limit: 3 }, { text: noText }),
    ).toHaveLength(3);
    expect(
      searchMail(many, { query: ' "*" ', limit: 3 }, { text: noText }),
    ).toEqual([]);
  });
});

describe('searchMail in a span', () => {
  const early = message({ subject: 'Budget', date: '2026-12-01T09:00:00Z' });
  const late = message({ subject: 'Budget', date: '2026-12-09T09:00:00Z' });

  it('keeps to messages that arrived from after and before before', () => {
    const found = (span: { after?: string; before?: string }) =>
      searchMail(
        [late, early],
        { query: 'budget', limit: 5, ...span },
        { text: noText },
      ).map((hit) => hit.id);
    expect(found({ after: '2026-12-05T00:00:00.000Z' })).toEqual([late.id]);
    expect(found({ before: '2026-12-05T00:00:00.000Z' })).toEqual([early.id]);
    expect(found({ after: '2026-12-01T09:00:00.000Z' })).toEqual([
      late.id,
      early.id,
    ]);
    expect(found({ before: '2026-12-01T09:00:00.000Z' })).toEqual([]);
  });

  it('lists the newest in the span when no words are typed', () => {
    const hits = searchMail(
      [late, early],
      { query: '', limit: 5, before: '2026-12-05T00:00:00.000Z' },
      { text: noText },
    );
    expect(hits.map((hit) => [hit.id, hit.snippet])).toEqual([
      [early.id, 'Ann Lee'],
    ]);
    expect(
      searchMail([late, early], { query: '', limit: 1 }, { text: noText }),
    ).toEqual([expect.objectContaining({ id: late.id })]);
  });

  it('finds each conversation once, by its best message', () => {
    const [first, second, other] = [
      message({ subject: 'Plan' }),
      message({ subject: 'Re: Plan' }),
      message({ subject: 'Plan B' }),
    ];
    const conversationOf = (id: number) =>
      id === other.id ? other.id : first.id;
    const hits = searchMail(
      [second, first, other],
      { query: 'plan', limit: 5 },
      { text: noText, conversationOf },
    );
    expect(hits.map((hit) => hit.id)).toEqual([second.id, other.id]);
    const newest = searchMail(
      [second, first, other],
      { query: '', limit: 5 },
      { text: noText, conversationOf },
    );
    expect(newest.map((hit) => hit.id)).toEqual([second.id, other.id]);
  });
});

describe('markWords', () => {
  it('marks words that start with a typed word, whatever the case', () => {
    expect(markWords('Lunch on Friday?', ['fri', 'lu'])).toBe(
      mark('[Lunch] on [Friday]?'),
    );
  });

  it('drops marker characters the mail itself holds', () => {
    expect(markWords(mark('a] [key'), ['key'])).toBe(mark('a [key]'));
  });

  it('never cuts an emoji in two', () => {
    // Both cuts land inside an emoji: before the match and after it.
    const text = `a😀${'c'.repeat(38)} key ${'d'.repeat(38)}😀 end`;
    const cut = markWords(text, ['key'], true);
    expect(cut.isWellFormed()).toBe(true);
    expect(cut.startsWith('…😀c')).toBe(true);
    expect(cut.endsWith('d😀…')).toBe(true);
  });

  it('never leaves a mark open when it cuts', () => {
    const text = `${'a '.repeat(50)}key ${'b '.repeat(5)}keyboard ${'c '.repeat(50)}`;
    const cut = markWords(text, ['key'], true);
    expect(cut.split(MATCH_START).length).toBe(cut.split(MATCH_END).length);
    expect(cut.startsWith('…')).toBe(true);
  });
});
