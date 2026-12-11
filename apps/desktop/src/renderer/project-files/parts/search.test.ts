// @vitest-environment happy-dom
import type { FolderIndexState, TextHit } from '@ariadne/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createFileSearch,
  READING_POLL_MS,
  SEARCH_PAUSE_MS,
  type FileSearchOptions,
} from './search.ts';
import { lineParts } from '../line-parts.ts';
import { hitsByFile, readingNote } from './text-hits.ts';

const P1 = '00000000-0000-4000-a000-000000000001';
const NONE_LEFT_OUT = { tooLarge: 0, binary: 0, notText: 0 };

const ready: FolderIndexState = {
  folder: '/work/game',
  state: 'ready',
  files: 10,
  leftOut: NONE_LEFT_OUT,
};
const reading = (read: number, total: number): FolderIndexState => ({
  folder: '/work/game',
  state: 'reading',
  read,
  total,
  leftOut: NONE_LEFT_OUT,
});

const hit = (within: string, line: number, text: string): TextHit => {
  const start = text.toLowerCase().indexOf('wave');
  return {
    path: `/work/game/${within}`,
    folder: '/work/game',
    within,
    line,
    text,
    marks: start < 0 ? [] : [{ start, end: start + 4 }],
  };
};

/** A promise the test settles by hand, for answers that come late. */
function later<T>() {
  let settle!: (value: T) => void;
  const promise = new Promise<T>((resolve) => (settle = resolve));
  return { promise, settle };
}

interface TextAnswer {
  hits: TextHit[];
  truncated: boolean;
  folders: FolderIndexState[];
}

function setup() {
  const textAnswers: Promise<TextAnswer>[] = [];
  const call = vi.fn(
    async (method: string, params: unknown): Promise<unknown> => {
      const { query } = params as { query: string };
      if (method === 'projectFiles.search')
        return {
          files: [
            {
              name: 'Wave.cs',
              path: '/work/game/Wave.cs',
              folder: '/work/game',
              within: 'Wave.cs',
            },
          ].filter((file) => file.name.toLowerCase().includes(query)),
          truncated: false,
        };
      return (
        textAnswers.shift() ?? { hits: [], truncated: false, folders: [ready] }
      );
    },
  );
  const actions = {
    open: vi.fn(),
    showInFolder: vi.fn(),
    linkInPage: vi.fn(),
    askAgent: vi.fn(),
  };
  const search = createFileSearch({
    api: { call } as unknown as FileSearchOptions['api'],
    actions,
    onActive: () => {},
  });
  document.body.replaceChildren(search.field, search.results);
  search.setProject(P1);
  const type = async (text: string) => {
    search.field.value = text;
    search.field.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(SEARCH_PAUSE_MS);
  };
  const texts = (selector: string) =>
    [...search.results.querySelectorAll(selector)]
      .filter((e) => !e.closest('[hidden]'))
      .map((e) => e.textContent);
  const asked = (method: string) =>
    call.mock.calls.filter(([name]) => name === method).length;
  return { search, call, actions, textAnswers, type, texts, asked };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('searching inside files', () => {
  it('shows names first, then the lines found in files under the file', async () => {
    const { textAnswers, type, texts, actions, search } = setup();
    const slow = later<TextAnswer>();
    textAnswers.push(slow.promise);
    await type('wave');
    // Names never wait for the search inside files.
    expect(texts('[aria-label="Files found by name"] .file-name')).toEqual([
      'Wave.cs',
    ]);
    expect(texts('.file-text-results .file-hint')).toEqual(['Searching…']);
    slow.settle({
      hits: [
        hit('src/Director.cs', 42, '        SpawnWave(3);'),
        hit('src/Director.cs', 50, 'wave = next;'),
        hit('Notes.md', 1, 'No wave yet'),
      ],
      truncated: false,
      folders: [ready],
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(texts('.file-group-label')).toEqual(['Names', 'In files']);
    expect(texts('.file-text-results > li > .file-row .file-item')).toEqual([
      'Director.cssrc',
      'Notes.md',
    ]);
    expect(texts('.file-line-item')).toEqual([
      '42SpawnWave(3);',
      '50wave = next;',
      '1No wave yet',
    ]);
    expect(texts('.file-line-item mark')).toEqual(['Wave', 'wave', 'wave']);
    const line =
      search.results.querySelector<HTMLButtonElement>('.file-line-item')!;
    expect(line.getAttribute('aria-label')).toBe(
      'Director.cs, line 42: SpawnWave(3);',
    );
    line.click();
    expect(actions.open).toHaveBeenCalledWith('/work/game/src/Director.cs');
    // Each line can be linked in a page or given to an agent.
    const row = line.closest('.file-row')!;
    const buttons = [...row.querySelectorAll('.file-actions button')];
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual([
      'Link Director.cs:42 in a page',
      'Ask an agent about Director.cs:42',
    ]);
    (buttons[0] as HTMLButtonElement).click();
    expect(actions.linkInPage).toHaveBeenCalledWith(
      '/work/game/src/Director.cs',
      'Director.cs:42',
      row,
      42,
    );
    (buttons[1] as HTMLButtonElement).click();
    expect(actions.askAgent).toHaveBeenCalledWith({
      path: '/work/game/src/Director.cs',
      line: 42,
      text: '        SpawnWave(3);',
    });
  });

  it('asks only for names below three letters, without group labels', async () => {
    const { type, texts, asked } = setup();
    await type('wa');
    expect(asked('projectFiles.search')).toBe(1);
    expect(asked('projectFiles.searchText')).toBe(0);
    expect(texts('.file-group-label')).toEqual([]);
    expect(texts('.file-name')).toEqual(['Wave.cs']);
  });

  it('says how far a folder is read, shows what it has and asks again until ready', async () => {
    const { textAnswers, type, texts, asked, search } = setup();
    textAnswers.push(
      Promise.resolve({
        hits: [hit('a.ts', 3, 'wave()')],
        truncated: false,
        folders: [reading(40_000, 150_000)],
      }),
      Promise.resolve({
        hits: [hit('a.ts', 3, 'wave()'), hit('b.ts', 9, 'wave(2)')],
        truncated: false,
        folders: [ready],
      }),
    );
    await type('wave');
    expect(texts('.file-text-results > .file-hint')).toEqual([
      'Reading files: 40,000 of 150,000',
    ]);
    expect(
      search.results.querySelector('.file-text-results > [role="status"]'),
    ).not.toBeNull();
    expect(texts('.file-line-text')).toEqual(['wave()']);
    const row =
      search.results.querySelector<HTMLButtonElement>('.file-line-item')!;
    row.focus();
    const words = row.querySelector('.file-line-text');
    await vi.advanceTimersByTimeAsync(READING_POLL_MS);
    expect(asked('projectFiles.searchText')).toBe(2);
    expect(texts('.file-text-results > .file-hint')).toEqual([]);
    expect(texts('.file-line-text')).toEqual(['wave()', 'wave(2)']);
    // The row found again stays, focus and all.
    expect(document.activeElement).toBe(row);
    // Its words were not drawn again: a press on them still lands.
    expect(row.querySelector('.file-line-text')).toBe(words);
    await vi.advanceTimersByTimeAsync(READING_POLL_MS * 3);
    expect(asked('projectFiles.searchText')).toBe(2);
  });

  it('stops asking once hidden', async () => {
    const { textAnswers, type, asked, search } = setup();
    textAnswers.push(
      Promise.resolve({
        hits: [],
        truncated: false,
        folders: [reading(1, 10)],
      }),
    );
    await type('wave');
    search.hide();
    await vi.advanceTimersByTimeAsync(READING_POLL_MS * 3);
    expect(asked('projectFiles.searchText')).toBe(1);
  });

  it('draws only the newest answer inside files', async () => {
    const { textAnswers, type, texts } = setup();
    const old = later<TextAnswer>();
    textAnswers.push(old.promise);
    await type('wav');
    textAnswers.push(
      Promise.resolve({
        hits: [hit('new.ts', 1, 'wave')],
        truncated: false,
        folders: [ready],
      }),
    );
    await type('wave');
    old.settle({
      hits: [hit('old.ts', 1, 'wav')],
      truncated: false,
      folders: [ready],
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(texts('.file-text-results .file-name')).toEqual(['new.ts']);
  });

  it('says when nothing is found, a folder failed or matches were cut short', async () => {
    const { textAnswers, type, texts } = setup();
    textAnswers.push(
      Promise.resolve({
        hits: [],
        truncated: false,
        folders: [
          ready,
          { folder: '/mnt/share', state: 'failed', message: 'It is gone.' },
        ],
      }),
      Promise.resolve({
        hits: [hit('a.ts', 1, 'wave')],
        truncated: true,
        folders: [ready],
      }),
    );
    await type('zzz');
    expect(texts('.file-text-results .file-hint')).toEqual([
      'Can’t search inside /mnt/share: It is gone.',
      'No files have “zzz” in them.',
    ]);
    await type('wave');
    expect(texts('.file-text-results .file-hint')).toEqual([
      'Only the first matches show. Type more to narrow them.',
    ]);
  });
});

describe('found lines', () => {
  it('drops indentation and marks only what was matched, whatever the marks', () => {
    expect(
      lineParts({
        text: '    let wave = Wave();',
        marks: [
          { start: 15, end: 19 },
          { start: 8, end: 12 },
          { start: 10, end: 14 },
          { start: 1, end: 2 },
          { start: 30, end: 40 },
        ],
      }),
    ).toEqual([
      { text: 'let ', match: false },
      { text: 'wave', match: true },
      { text: ' =', match: true },
      { text: ' ', match: false },
      { text: 'Wave', match: true },
      { text: '();', match: false },
    ]);
  });

  it('groups hits by file in the order files first appear', () => {
    const hits = [hit('b', 1, 'x'), hit('a', 2, 'x'), hit('b', 5, 'x')];
    expect(
      hitsByFile(hits).map((file) => [
        file.within,
        file.lines.map((h) => h.line),
      ]),
    ).toEqual([
      ['b', [1, 5]],
      ['a', [2]],
    ]);
  });

  it('adds up the folders still read, and says nothing once all are ready', () => {
    expect(readingNote([ready])).toBeUndefined();
    expect(readingNote([reading(0, 0)])).toBe('Reading files…');
    expect(readingNote([reading(10, 100), ready, reading(5, 1_000)])).toBe(
      'Reading files: 15 of 1,100',
    );
  });
});
