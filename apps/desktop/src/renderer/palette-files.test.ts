import type { RpcResult, TextHit } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import {
  queueFileSearch,
  fileHit,
  fileHits,
  MAX_FILE_HITS,
  wantsFiles,
} from './palette-files.ts';
import { snippetParts } from './palette-rows.ts';

type TextAnswer = RpcResult<'projectFiles.searchText'>;

const line = (path: string, number: number, text = 'spawnWave()'): TextHit => ({
  path,
  folder: '/work',
  within: path.slice('/work/'.length),
  line: number,
  text,
  marks: [{ start: 0, end: 5 }],
});

const answer = (hits: TextHit[]): TextAnswer => ({
  hits,
  truncated: false,
  folders: [],
});

describe('fileHit', () => {
  it('names the file and line, and marks the words without the indentation', () => {
    const hit = fileHit({
      ...line('/work/Scripts/Director.cs', 42, '\t  SpawnWave();'),
      marks: [{ start: 3, end: 8 }],
    });
    expect(hit).toMatchObject({
      kind: 'file',
      id: '/work/Scripts/Director.cs',
      path: '/work/Scripts/Director.cs',
      title: 'Director.cs:42',
      tag: 'In files',
    });
    expect(snippetParts(hit.snippet)).toEqual([
      { text: 'Spawn', match: true },
      { text: 'Wave();', match: false },
    ]);
  });

  it('never takes marker characters in the file for matches', () => {
    const hit = fileHit({
      ...line('/work/a.bin', 1, 'wave\u0002x\u0003'),
      marks: [{ start: 0, end: 4 }],
    });
    expect(snippetParts(hit.snippet)).toEqual([
      { text: 'wave', match: true },
      { text: 'x', match: false },
    ]);
  });
});

describe('fileHits', () => {
  it('lists the first line of each file, up to a few files', () => {
    const hits = [
      line('/work/a.cs', 1),
      line('/work/a.cs', 9),
      ...Array.from({ length: 8 }, (_, i) => line(`/work/f${i}.cs`, 3)),
    ];
    const rows = fileHits(hits);
    expect(rows).toHaveLength(MAX_FILE_HITS);
    expect(rows.map((row) => row.title).slice(0, 2)).toEqual([
      'a.cs:1',
      'f0.cs:3',
    ]);
  });
});

describe('wantsFiles', () => {
  it('needs three letters and no command marker', () => {
    expect(wantsFiles('sp')).toBe(false);
    expect(wantsFiles(' spa ')).toBe(true);
    expect(wantsFiles('> spawn')).toBe(false);
  });
});

describe('queueFileSearch', () => {
  it('keeps one call on its way and sends only the newest waiting query', async () => {
    const asked: string[] = [];
    const releases: ((value: TextAnswer) => void)[] = [];
    const search = queueFileSearch(({ query }) => {
      asked.push(query);
      return new Promise<TextAnswer>((resolve) => releases.push(resolve));
    });
    const first = search({ projectId: 'p', query: 'spa' });
    const second = search({ projectId: 'p', query: 'spaw' });
    const third = search({ projectId: 'p', query: 'spawn' });
    expect(asked).toEqual(['spa']);
    expect(await second).toEqual([]);
    releases[0]!(answer([line('/work/a.cs', 1)]));
    expect((await first).map((row) => row.title)).toEqual(['a.cs:1']);
    expect(asked).toEqual(['spa', 'spawn']);
    releases[1]!(answer([line('/work/b.cs', 2)]));
    expect((await third).map((row) => row.title)).toEqual(['b.cs:2']);
  });

  it('sends the waiting query when the one before it fails', async () => {
    let fail: (error: Error) => void = () => undefined;
    const asked: string[] = [];
    const search = queueFileSearch(({ query }) => {
      asked.push(query);
      if (query === 'bad') return new Promise((_, reject) => (fail = reject));
      return Promise.resolve(answer([]));
    });
    const bad = search({ projectId: 'p', query: 'bad' });
    const good = search({ projectId: 'p', query: 'good' });
    fail(new Error('gone'));
    await expect(bad).rejects.toThrow('gone');
    expect(await good).toEqual([]);
    expect(asked).toEqual(['bad', 'good']);
  });
});
