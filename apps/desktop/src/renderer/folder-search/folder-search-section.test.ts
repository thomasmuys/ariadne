// @vitest-environment happy-dom
import type {
  FolderSearchFolder,
  FolderSearchSettings,
} from '@ariadne/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createFolderSearch,
  indexText,
  leftOutText,
  type FolderSearchPart,
} from './folder-search-section.ts';

const NONE = { tooLarge: 0, binary: 0, notText: 0 };

const ready = (folder: string, on = true): FolderSearchFolder => ({
  folder,
  projects: ['Ember Run'],
  on,
  index: on
    ? { folder, state: 'ready', files: 1234, leftOut: NONE }
    : { folder, state: 'off' },
  bytes: on ? 3 * 1024 * 1024 : 0,
});

describe('folder words', () => {
  it('says how far an index is, and what it left out', () => {
    expect(indexText(ready('/work/Ember'))).toBe(
      '1,234 files read, 3.0 MB on disk.',
    );
    expect(indexText(ready('/work/Ember', false))).toBe('Not searched inside.');
    expect(
      indexText({
        ...ready('/work/Ember'),
        index: {
          folder: '/work/Ember',
          state: 'reading',
          read: 40_000,
          total: 150_000,
          leftOut: NONE,
        },
      }),
    ).toBe('Reading files: 40,000 of 150,000.');
    expect(leftOutText(NONE)).toBe('');
    expect(leftOutText({ tooLarge: 2, binary: 1200, notText: 0 })).toBe(
      'Left out: 2 over 1 MB, 1,200 binary.',
    );
  });
});

describe('createFolderSearch', () => {
  let part: FolderSearchPart;
  let call: ReturnType<typeof vi.fn>;
  /** Answers waiting, by method, in the order asked. */
  let answers: {
    method: string;
    params: unknown;
    resolve: (settings: FolderSearchSettings) => void;
  }[];

  beforeEach(() => {
    answers = [];
    call = vi.fn(
      (method: string, params: unknown) =>
        new Promise<FolderSearchSettings>((resolve) => {
          answers.push({ method, params, resolve });
        }),
    );
    part = createFolderSearch({
      api: { call } as never,
      connected: () => true,
      onError: () => undefined,
    });
    document.body.append(part.element);
  });

  afterEach(() => {
    part.hide();
    part.element.remove();
  });

  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
  const boxes = () =>
    [...part.element.querySelectorAll<HTMLInputElement>('li input')].map(
      (box) => box.checked,
    );

  it('lists each folder with its switch and Read again, and sends a switch', async () => {
    part.show();
    answers[0]?.resolve({
      newFolders: true,
      folders: [ready('/work/Ember'), ready('/work/Notes', false)],
    });
    await flush();
    const rows = [...part.element.querySelectorAll('li')];
    expect(rows.map((row) => row.textContent)).toEqual([
      'Ember/work/Ember · Ember Run1,234 files read, 3.0 MB on disk.Read again',
      'Notes/work/Notes · Ember RunNot searched inside.',
    ]);
    expect(rows[0]?.querySelector('button')?.textContent).toBe('Read again');
    expect(rows[1]?.querySelector('button')).toBeNull();
    expect(
      part.element.querySelector<HTMLInputElement>('#folder-search-new')
        ?.checked,
    ).toBe(true);

    const box = rows[0]?.querySelector('input');
    if (!box) throw new Error('No switch');
    box.checked = false;
    box.dispatchEvent(new Event('change'));
    expect(call).toHaveBeenLastCalledWith('projectFiles.setFolderSearch', {
      folder: '/work/Ember',
      on: false,
    });
  });

  it('keeps a switch the user changed over an older answer', async () => {
    part.show();
    answers[0]?.resolve({ newFolders: true, folders: [ready('/work/Ember')] });
    await flush();
    const box = part.element.querySelector<HTMLInputElement>('li input');
    if (!box) throw new Error('No switch');
    box.checked = false;
    box.dispatchEvent(new Event('change'));
    // A load that started before lands now; then the switch's own answer.
    part.show();
    answers[2]?.resolve({ newFolders: true, folders: [ready('/work/Ember')] });
    await flush();
    expect(boxes()).toEqual([false]);
    answers[1]?.resolve({
      newFolders: true,
      folders: [ready('/work/Ember', false)],
    });
    await flush();
    expect(boxes()).toEqual([false]);
  });

  it('asks again while a folder is being read, and stops when hidden', async () => {
    vi.useFakeTimers();
    try {
      part.show();
      answers[0]?.resolve({
        newFolders: true,
        folders: [
          {
            ...ready('/work/Ember'),
            index: {
              folder: '/work/Ember',
              state: 'reading',
              read: 1,
              total: 10,
              leftOut: NONE,
            },
          },
        ],
      });
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(1000);
      expect(answers).toHaveLength(2);
      part.hide();
      answers[1]?.resolve({
        newFolders: true,
        folders: [ready('/work/Ember')],
      });
      await vi.advanceTimersByTimeAsync(5000);
      expect(answers).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
