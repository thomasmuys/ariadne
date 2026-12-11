import { describe, expect, it } from 'vitest';
import type { Shortcut } from '@ariadne/contracts';
import type { Command } from './commands/registry.ts';
import { pageHit } from './palette.ts';
import {
  MAX_RECENT_HITS,
  recentHits,
  suggestedHits,
  suggestions,
} from './palette-start.ts';

const page = (id: string): Shortcut => ({ kind: 'page', id, title: id });
const edited = (id: string) => pageHit({ id, title: id, snippet: '' });
const ids = (hits: { id: string }[]) => hits.map((hit) => hit.id);

describe('recentHits', () => {
  it('lists opened items first, fills up with edited pages, each once', () => {
    const hits = recentHits({
      opened: [page('a'), { kind: 'task', id: 't', title: 'T', key: 'T-1' }],
      edited: [edited('a'), edited('b')],
      skip: () => false,
    });
    expect(ids(hits)).toEqual(['a', 't', 'b']);
    expect(hits[1]).toMatchObject({ kind: 'task', key: 'T-1' });
    expect(hits.every((hit) => hit.section === 'Recent')).toBe(true);
  });

  it('keeps to eight and leaves out what skip turns down', () => {
    const opened = Array.from({ length: 12 }, (_, i) => page(`p${i}`));
    const hits = recentHits({
      opened,
      edited: [],
      skip: (item) => item.id === 'p0',
    });
    expect(hits).toHaveLength(MAX_RECENT_HITS);
    expect(hits[0]?.id).toBe('p1');
  });

  it('marks a conversation as a chat row', () => {
    const [hit] = recentHits({
      opened: [{ kind: 'conversation', id: 'c', title: 'Plan' }],
      edited: [],
      skip: () => false,
    });
    expect(hit).toMatchObject({ kind: 'chat', tag: 'Chat' });
  });
});

describe('suggestions', () => {
  const place = {
    view: 'page',
    hasPage: true,
    project: undefined,
    assistantOpen: false,
  };
  const titles = (view: string, extra = {}) =>
    suggestions({ ...place, view, ...extra }).map((s) => s.title ?? s.id);

  it('suggests what fits each view first', () => {
    expect(titles('page', { project: 'Game' })).toEqual([
      'Ask the assistant about this page',
      'New task in Game',
      'today.open',
      'page.new',
    ]);
    expect(titles('mail')[0]).toBe('mail.new');
    expect(titles('runs')[0]).toBe('runs.start');
    expect(titles('tasks').slice(0, 2)).toEqual(['tasks.new', 'runs.start']);
  });

  it('asks about the page only when one is open', () => {
    expect(titles('page', { hasPage: false })).toContain('assistant.toggle');
  });

  it('leaves the assistant out where it shows already', () => {
    expect(titles('chat')).not.toContain('assistant.toggle');
    expect(titles('page', { assistantOpen: true })).not.toContain(
      'Ask the assistant about this page',
    );
  });

  it('lists only commands that can run now, with their keys', () => {
    const commands: Command[] = [
      { id: 'today.open', title: 'Open Today', key: 'd', run: () => {} },
      { id: 'page.new', title: 'New page', run: () => {} },
    ];
    const hits = suggestedHits(place, commands, false);
    expect(hits.map((hit) => [hit.title, hit.shortcut])).toEqual([
      ['Open Today', 'Ctrl D'],
      ['New page', undefined],
    ]);
    expect(hits.every((hit) => hit.section === 'Suggested')).toBe(true);
  });
});
