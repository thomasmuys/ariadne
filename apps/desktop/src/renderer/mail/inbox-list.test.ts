// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { createInboxList } from './inbox-list.ts';
import { mailRow } from './mail-test-setup.ts';

const message = (id: number) => {
  const from = { name: `Sender ${id}`, address: `sender${id}@example.com` };
  return mailRow(id, {
    from,
    people: [from],
    subject: `Message ${id}`,
    seen: true,
    messageId: null,
  });
};

function setup(count: number) {
  const area = document.createElement('div');
  const opened: number[] = [];
  const inbox = createInboxList({
    area,
    open: (id) => opened.push(id),
    me: () => 'me@example.com',
  });
  area.append(inbox.element);
  document.body.append(area);
  const messages = Array.from({ length: count }, (_, at) => message(at + 1));
  const drawn = () =>
    [...inbox.element.querySelectorAll<HTMLElement>('.mail-item')].map((row) =>
      Number(row.dataset['mailId']),
    );
  const row = (id: number) =>
    inbox.element.querySelector<HTMLElement>(`[data-mail-id="${id}"]`);
  return { inbox, messages, drawn, row, opened };
}

afterEach(() => document.body.replaceChildren());

describe('the inbox', () => {
  it('draws only the rows near the view of a big inbox', () => {
    const t = setup(5000);
    t.inbox.render(t.messages, undefined);
    expect(t.drawn()[0]).toBe(1);
    expect(t.drawn().length).toBeGreaterThan(5);
    expect(t.drawn().length).toBeLessThan(200);
    const first = t.inbox.element.querySelector('li')!;
    expect(first.getAttribute('aria-posinset')).toBe('1');
    expect(first.getAttribute('aria-setsize')).toBe('5000');
  });

  it('moves the keyboard down past the rows drawn', () => {
    const t = setup(5000);
    t.inbox.render(t.messages, undefined);
    const last = t.drawn().at(-1)!;
    t.row(last)!.focus();
    t.row(last)!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
    );
    expect(document.activeElement).toBe(t.row(last + 1));
  });

  it('puts the keyboard on the open message, drawn or not', () => {
    const t = setup(5000);
    t.inbox.render(t.messages, 4000);
    expect(t.row(4000)).toBeNull();
    t.inbox.focusCurrent();
    expect(document.activeElement).toBe(t.row(4000));
    t.inbox.render(t.messages, undefined);
    t.inbox.focusCurrent();
    expect(document.activeElement).toBe(t.row(1));
  });
});

describe('a conversation’s row', () => {
  const ann = { name: 'Ann Lee', address: 'ann@example.com' };
  const me = { name: 'Me Myself', address: 'ME@example.com' };

  it('names who is in it, the user as me, and how many messages it holds', () => {
    const t = setup(0);
    t.inbox.render(
      [mailRow(7, { people: [ann, me], count: 3, subject: 'Plan' })],
      undefined,
    );
    const row = t.row(7)!;
    expect(row.querySelector('.mail-item-from')?.textContent).toBe('Ann, me');
    expect(row.querySelector('.mail-item-count')?.textContent).toBe('3');
    expect(row.getAttribute('aria-label')).toMatch(
      /^Unread, Ann, me, 3 messages, Plan, /,
    );
  });

  it('shows no count for a single message, and the full name of one person', () => {
    const t = setup(0);
    t.inbox.render([mailRow(8, { people: [ann] })], undefined);
    expect(t.row(8)?.querySelector('.mail-item-count')).toBeNull();
    expect(t.row(8)?.querySelector('.mail-item-from')?.textContent).toBe(
      'Ann Lee',
    );
  });
});
