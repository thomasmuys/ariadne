// @vitest-environment happy-dom
import type { MailSummary } from '@ariadne/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { createInboxList } from './inbox-list.ts';

const message = (id: number): MailSummary => ({
  id,
  from: { name: `Sender ${id}`, address: `sender${id}@example.com` },
  subject: `Message ${id}`,
  date: '2026-12-10T09:00:00.000Z',
  seen: true,
  triage: null,
  summary: null,
  replied: false,
  messageId: null,
});

function setup(count: number) {
  const area = document.createElement('div');
  const opened: number[] = [];
  const inbox = createInboxList({ area, open: (id) => opened.push(id) });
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
