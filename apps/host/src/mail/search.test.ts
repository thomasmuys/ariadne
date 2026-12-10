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
    ...fields,
  };
}

const noText = () => undefined;

describe('searchMail', () => {
  it('finds a sender by the start of their name or address', () => {
    const ann = message({});
    const bob = message({ from: { name: '', address: 'bob@annex.org' } });
    expect(searchMail([ann, bob], 'lee', 5, noText)).toEqual([
      {
        id: ann.id,
        from: ann.from,
        subject: 'Hello',
        date: ann.date,
        seen: false,
        snippet: mark('Ann [Lee]'),
      },
    ]);
    // "ann" starts a word of both addresses, but not "x".
    expect(searchMail([ann, bob], 'ann', 5, noText)).toHaveLength(2);
    expect(searchMail([ann, bob], 'nnex', 5, noText)).toEqual([]);
  });

  it('ignores accents both ways', () => {
    const lea = message({ from: { name: 'Léa Martin', address: 'lm@x.org' } });
    expect(searchMail([lea], 'lea', 5, noText)[0]?.snippet).toBe(
      mark('[Léa] Martin'),
    );
    expect(searchMail([lea], 'LÉA', 5, noText)).toHaveLength(1);
    const decomposed = message({ subject: 'Cafe\u0301 menu' });
    expect(searchMail([decomposed], 'café', 5, noText)).toHaveLength(1);
  });

  it('needs every word, across subject and sender', () => {
    const invoice = message({ subject: 'Invoice for December' });
    const other = message({ subject: 'December plans' });
    const hits = searchMail([invoice, other], 'ann invoice', 5, noText);
    expect(hits.map((hit) => hit.id)).toEqual([invoice.id]);
  });

  it('lists header matches before text matches, each newest first', () => {
    const byText = message({ summary: 'About the budget review' });
    const newer = message({ subject: 'Budget' });
    const older = message({ subject: 'Budget draft' });
    const hits = searchMail([byText, newer, older], 'budget', 5, noText);
    expect(hits.map((hit) => hit.id)).toEqual([newer.id, older.id, byText.id]);
    expect(hits[2]?.snippet).toBe(mark('Ann Lee: About the [budget] review'));
  });

  it('reads kept body text, around the first match', () => {
    const opened = message({});
    const body = `${'word '.repeat(30)}the parcel arrives friday ${'more '.repeat(30)}`;
    const [hit] = searchMail([opened], 'parcel', 5, (id) =>
      id === opened.id ? body : undefined,
    );
    expect(hit?.snippet.startsWith('Ann Lee: …')).toBe(true);
    expect(hit?.snippet.endsWith('…')).toBe(true);
    expect(hit?.snippet).toContain(mark('[parcel]'));
    expect(hit?.snippet.length).toBeLessThan(120);
  });

  it('stops at the limit and ignores text that has no word', () => {
    const many = Array.from({ length: 10 }, () => message({}));
    expect(searchMail(many, 'hello', 3, noText)).toHaveLength(3);
    expect(searchMail(many, ' "*" ', 3, noText)).toEqual([]);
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
