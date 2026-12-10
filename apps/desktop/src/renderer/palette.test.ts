import {
  MATCH_END,
  MATCH_START,
  type Page,
  type TaskStatus,
} from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import type { Command } from './commands/registry.ts';
import {
  commandHits,
  commandQuery,
  matchTasks,
  MAX_COMMAND_HITS,
  wantsMeaning,
  withCommandHits,
  MAX_TASK_HITS,
  pageHit,
  recentPages,
  MAX_HITS,
  snippetParts,
  withMeaningHits,
  withTaskHits,
} from './palette.ts';

describe('snippetParts', () => {
  it('splits matched words from plain text', () => {
    expect(
      snippetParts(`…about ${MATCH_START}weaving${MATCH_END} threads`),
    ).toEqual([
      { text: '…about ', match: false },
      { text: 'weaving', match: true },
      { text: ' threads', match: false },
    ]);
  });

  it('keeps markup as text', () => {
    expect(snippetParts('<img src=x onerror=alert(1)>')).toEqual([
      { text: '<img src=x onerror=alert(1)>', match: false },
    ]);
  });
});

describe('recentPages', () => {
  const page = (id: string, updatedAt: string): Page => ({
    id,
    parentId: null,
    title: id,
    position: 0,
    isTemplate: false,
    icon: '',
    projectId: null,
    updatedAt,
  });

  it('lists the most recently edited pages first', () => {
    const pages = [
      page('a', '2026-12-01T00:00:00.000Z'),
      page('b', '2026-12-03T00:00:00.000Z'),
      page('c', '2026-12-02T00:00:00.000Z'),
    ];
    expect(recentPages(pages, 2).map((p) => p.id)).toEqual(['b', 'c']);
  });
});

describe('matchTasks', () => {
  const task = (n: number, title: string, status: TaskStatus = 'todo') => ({
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    key: `T-${n}`,
    title,
    status,
    position: 0,
    priority: 'none' as const,
    dueDate: null,
    labels: [] as string[],
    kind: 'task' as const,
    parentId: null,
    doneAt: null,
    projectId: null,
    sprintId: null,
    fieldValues: {},
    blockedBy: [],
    repeat: null,
    remindAt: null,
    createdAt: '2026-12-09T00:00:00.000Z',
    updatedAt: `2026-12-09T00:00:0${n % 10}.000Z`,
  });
  const tasks = [
    task(3, 'Write the intro'),
    task(13, 'Fix T-3 typo'),
    task(4, 'Write the outro', 'done'),
    task(5, 'Rewrite intro'),
  ];
  const keys = (query: string) => matchTasks(query, tasks).map((t) => t.key);

  it('finds a task by its key, however it is typed', () => {
    expect(keys('T-3')[0]).toBe('T-3');
    expect(keys('t3')[0]).toBe('T-3');
    expect(keys(' t-13 ')).toEqual(['T-13']);
    expect(keys('T-99')).toEqual([]);
  });

  it('finds tasks with every typed word in the title, open ones first', () => {
    expect(keys('write')).toEqual(['T-5', 'T-3', 'T-4']);
    expect(keys('WRITE intro')).toEqual(['T-5', 'T-3']);
    expect(keys('')).toEqual([]);
  });

  it('lists a key match once, before title matches', () => {
    expect(keys('T-3')).toEqual(['T-3', 'T-13']);
  });

  it('caps title matches', () => {
    const many = Array.from({ length: 9 }, (_, i) => task(i + 1, 'Same'));
    expect(matchTasks('same', many)).toHaveLength(MAX_TASK_HITS);
  });

  it('puts tasks before pages', () => {
    const page = pageHit({ id: 'p', title: 'Intro', snippet: '' });
    expect(withTaskHits('T-3', tasks, [page])).toEqual([
      {
        kind: 'task',
        id: tasks[0]!.id,
        title: 'Write the intro',
        snippet: '',
        key: 'T-3',
      },
      {
        kind: 'task',
        id: tasks[1]!.id,
        title: 'Fix T-3 typo',
        snippet: '',
        key: 'T-13',
      },
      page,
    ]);
  });
});

describe('withMeaningHits', () => {
  const words = pageHit({ id: 'p1', title: 'Waves', snippet: '' });

  it('adds meaning matches after word matches, marked as related', () => {
    expect(
      withMeaningHits(
        [words],
        [
          {
            kind: 'page',
            id: 'p2',
            title: 'Combat',
            snippet: 'Spawns',
            score: 0.4,
          },
          {
            kind: 'task',
            id: 't1',
            key: 'T-4',
            title: 'Boss',
            snippet: '',
            score: 0.3,
          },
        ],
      ),
    ).toEqual([
      words,
      {
        kind: 'page',
        id: 'p2',
        title: 'Combat',
        snippet: 'Spawns',
        related: true,
      },
      {
        kind: 'task',
        id: 't1',
        key: 'T-4',
        title: 'Boss',
        snippet: '',
        related: true,
      },
    ]);
  });

  it('leaves out what the words already found', () => {
    expect(
      withMeaningHits(
        [words],
        [{ kind: 'page', id: 'p1', title: 'Waves', snippet: 'x', score: 0.9 }],
      ),
    ).toEqual([words]);
  });

  it('keeps every word match but caps the related ones', () => {
    const many = Array.from({ length: MAX_HITS }, (_, i) =>
      pageHit({ id: `w${i}`, title: '', snippet: '' }),
    );
    const meaning = [
      { kind: 'page' as const, id: 'm', title: '', snippet: '', score: 0.5 },
    ];
    expect(withMeaningHits(many, meaning)).toHaveLength(MAX_HITS);
    expect(withMeaningHits([], meaning)).toHaveLength(1);
  });
});

describe('commands in the palette', () => {
  const command = (title: string, extra: Partial<Command> = {}): Command => ({
    id: title,
    title,
    run: () => {},
    ...extra,
  });
  const commands = [
    command('New page'),
    command('New task', { keywords: ['create'] }),
    command('Open Today', { key: 'd' }),
    command('Switch to dark theme'),
  ];
  const page = pageHit({ id: 'p', title: 'New task ideas', snippet: '' });

  it('reads the text after a leading > as a command query', () => {
    expect(commandQuery('> dark')).toBe(' dark');
    expect(commandQuery('  >')).toBe('');
    expect(commandQuery('dark')).toBeUndefined();
    expect(wantsMeaning('> dark theme')).toBe(false);
  });

  it('lists only commands after >, title matches first, with their keys', () => {
    expect(
      commandHits('', commands, false).map((hit) => hit.title),
    ).toHaveLength(4);
    expect(commandHits('o', commands, false)).toEqual([
      {
        kind: 'command',
        id: 'Open Today',
        title: 'Open Today',
        snippet: '',
        shortcut: 'Ctrl D',
      },
    ]);
    expect(commandHits('dark', commands, true).map((hit) => hit.title)).toEqual(
      ['Switch to dark theme'],
    );
  });

  it('puts title matches before search results and word matches after', () => {
    const titles = (query: string) =>
      withCommandHits(query, commands, [page], false).map((hit) => hit.title);
    expect(titles('new task')).toEqual(['New task', 'New task ideas']);
    expect(titles('new')).toEqual(['New page', 'New task', 'New task ideas']);
    expect(titles('create')).toEqual(['New task ideas', 'New task']);
    expect(titles('dark')).toEqual(['New task ideas', 'Switch to dark theme']);
  });

  it('lists no commands for one letter, and only a few for many matches', () => {
    expect(withCommandHits('n', commands, [page], false)).toEqual([page]);
    const many = Array.from({ length: 6 }, (_, i) => command(`New thing ${i}`));
    const hits = withCommandHits('new', many, [], false);
    expect(hits).toHaveLength(MAX_COMMAND_HITS);
  });
});
