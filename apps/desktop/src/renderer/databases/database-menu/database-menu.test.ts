// @vitest-environment happy-dom
import type { Page } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import type { NoticeAction } from '../../notice.ts';
import type { Shell } from '../../shell.ts';
import { duplicateDatabase } from './database-menu.ts';

/* Duplicating a database from its menu or Ctrl+K (#914). */

const BUGS = '10000000-0000-4000-8000-000000000001';
const COPY = '10000000-0000-4000-8000-000000000002';

const page = (id: string, title: string): Page => ({
  id,
  parentId: null,
  title,
  icon: '',
  position: 0,
  isTemplate: false,
  isDatabase: true,
  projectId: null,
  updatedAt: '2026-12-12T08:00:00.000Z',
});

function setup({ saved = true } = {}) {
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  const notices: { text: string; action?: NoticeAction | undefined }[] = [];
  const opened: string[] = [];
  const work: Promise<unknown>[] = [];
  let answer: (copy: Page) => void = () => {};
  const shell = {
    api: {
      call: (method: string, params: Record<string, unknown>) => {
        calls.push({ method, params });
        if (method === 'databases.duplicate') {
          return new Promise<Page>((resolve) => (answer = resolve));
        }
        return Promise.resolve({ deleted: [params.id] });
      },
    },
    run: (promise: Promise<unknown>) => void work.push(promise),
    showNotice: (text: string, action?: NoticeAction) =>
      notices.push({ text, action }),
    saveAll: () => Promise.resolve(saved),
    refresh: () => Promise.resolve(),
    showPages: () => {},
    openPage: (id: string) => {
      opened.push(id);
      return Promise.resolve();
    },
  } as unknown as Shell;
  const settle = () => new Promise((resolve) => setTimeout(resolve));
  return {
    shell,
    calls,
    notices,
    opened,
    work,
    settle,
    answer: (copy: Page) => answer(copy),
  };
}

describe('duplicating a database', () => {
  it('opens the copy and takes it back with Undo', async () => {
    const t = setup();
    const done = duplicateDatabase(t.shell, page(BUGS, 'Bugs'), true);
    await t.settle();
    expect(t.notices.map((n) => n.text)).toEqual(['Copying “Bugs”…']);
    t.answer(page(COPY, 'Bugs copy'));
    await done;

    expect(t.calls[0]).toEqual({
      method: 'databases.duplicate',
      params: { id: BUGS, withRows: true },
    });
    expect(t.opened).toEqual([COPY]);
    const told = t.notices.at(-1)!;
    expect(told.text).toBe('Copied “Bugs” with its rows.');
    told.action!.run();
    await Promise.all(t.work);
    expect(t.calls.at(-1)).toEqual({
      method: 'pages.delete',
      params: { id: COPY },
    });
  });

  it('copies once while a copy is under way', async () => {
    const t = setup();
    const first = duplicateDatabase(t.shell, page(BUGS, 'Bugs'), false);
    await duplicateDatabase(t.shell, page(BUGS, 'Bugs'), false);
    await t.settle();
    t.answer(page(COPY, 'Bugs copy'));
    await first;
    expect(t.calls.filter((c) => c.method === 'databases.duplicate')).toEqual([
      { method: 'databases.duplicate', params: { id: BUGS, withRows: false } },
    ]);
    expect(t.notices.at(-1)?.text).toBe('Copied “Bugs” without its rows.');
  });

  it('copies nothing when the last edits could not be saved', async () => {
    const t = setup({ saved: false });
    await expect(
      duplicateDatabase(t.shell, page(BUGS, 'Bugs'), false),
    ).rejects.toThrow('Could not save your changes');
    expect(t.calls).toEqual([]);
    // Free to try again.
    const again = setup();
    const retry = duplicateDatabase(again.shell, page(BUGS, 'Bugs'), false);
    await again.settle();
    expect(again.calls).toHaveLength(1);
    again.answer(page(COPY, 'Bugs copy'));
    await retry;
  });
});
