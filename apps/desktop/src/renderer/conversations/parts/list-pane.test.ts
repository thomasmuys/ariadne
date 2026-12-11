// @vitest-environment happy-dom
import { Conversation } from '@ariadne/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { createListPane } from './list-pane.ts';

const conversation = (at: number): Conversation =>
  Conversation.parse({
    id: `00000000-0000-4000-8000-${String(at).padStart(12, '0')}`,
    title: `Conversation ${at}`,
    status: 'idle',
    ai: null,
    createdAt: '2026-12-10T09:00:00.000Z',
    updatedAt: '2026-12-10T09:00:00.000Z',
  });

afterEach(() => document.body.replaceChildren());

describe('the list of conversations', () => {
  it('draws only the rows near the view of a long history', () => {
    const area = document.createElement('div');
    const pane = createListPane({ area, select: () => {} });
    area.append(pane.element);
    document.body.append(area);
    const all = Array.from({ length: 500 }, (_, at) => conversation(at));
    pane.render(all, all[0]!.id);
    const rows = pane.element.querySelectorAll('.chat-item');
    expect(rows[0]!.textContent).toContain('Conversation 0');
    expect(rows.length).toBeGreaterThan(5);
    expect(rows.length).toBeLessThan(200);
    const first = pane.element.querySelector('li')!;
    expect(first.getAttribute('aria-setsize')).toBe('500');
    expect(rows[0]!.getAttribute('aria-current')).toBe('true');
  });
});
