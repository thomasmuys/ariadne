import { describe, expect, it, vi } from 'vitest';
import { matchCommand, rankCommands } from './rank.ts';
import type { Command } from './registry.ts';

const command = (title: string, extra: Partial<Command> = {}): Command => ({
  id: title,
  title,
  run: vi.fn(),
  ...extra,
});

describe('matchCommand', () => {
  const newTask = command('New task', { keywords: ['create', 'todo'] });

  it('matches by the start of the title first', () => {
    expect(matchCommand('new t', newTask)).toBe('title');
    expect(matchCommand('  NEW   task ', newTask)).toBe('title');
    expect(matchCommand('', newTask)).toBe('title');
  });

  it('matches when every typed word starts a word of the title or keywords', () => {
    expect(matchCommand('task', newTask)).toBe('words');
    expect(matchCommand('create ta', newTask)).toBe('words');
    expect(matchCommand('dark', command('Switch to dark theme'))).toBe('words');
  });

  it('does not match letters inside words, or other words', () => {
    expect(matchCommand('ask', newTask)).toBeUndefined();
    expect(matchCommand('new page', newTask)).toBeUndefined();
  });
});

describe('rankCommands', () => {
  it('puts title matches first, each group by title, and drops the rest', () => {
    const ranked = rankCommands('new', [
      command('Open news'),
      command('New task'),
      command('New page'),
      command('Ask AI'),
    ]);
    expect(ranked.map((r) => [r.command.title, r.match])).toEqual([
      ['New page', 'title'],
      ['New task', 'title'],
      ['Open news', 'words'],
    ]);
  });
});
