// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  BookmarkImportResult,
  BookmarkSource,
} from '../../browser-tabs/bookmark-import-channels.ts';
import {
  importSummary,
  mountBookmarkImportSetting,
} from './bookmark-import-setting.ts';

afterEach(() => {
  document.body.replaceChildren();
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function setUp(
  sources: BookmarkSource[][],
  importBookmarks: (source: string) => Promise<BookmarkImportResult | null>,
) {
  const root = document.createElement('div');
  document.body.append(root);
  const answers = [...sources];
  const api = {
    bookmarkSources: vi.fn(() =>
      Promise.resolve(answers.length > 1 ? answers.shift()! : answers[0]!),
    ),
    importBookmarks: vi.fn(importBookmarks),
  };
  const part = mountBookmarkImportSetting(root, api);
  const find = (text: string) =>
    [...root.querySelectorAll('button')].find((b) => b.textContent === text);
  return { root, part, api, find };
}

const CHROME = { id: 'chrome:Default', label: 'Chrome' };
const EDGE = { id: 'edge:Default', label: 'Edge' };

describe('importSummary', () => {
  it('says what was added, already there and left out', () => {
    expect(
      importSummary({ added: 1200, existing: 3, overLimit: 1, found: 1204 }),
    ).toBe(
      'Added 1,200 bookmarks. 3 were already in your bookmarks. 1 was left out: Ariadne keeps at most 2,000 bookmarks.',
    );
    expect(
      importSummary({ added: 0, existing: 4, overLimit: 0, found: 4 }),
    ).toBe('All 4 bookmarks are already in your bookmarks.');
    expect(
      importSummary({ added: 0, existing: 1, overLimit: 0, found: 1 }),
    ).toBe('That bookmark is already in your bookmarks.');
    expect(
      importSummary({ added: 0, existing: 0, overLimit: 0, found: 0 }),
    ).toBe('No bookmarks were found there.');
    expect(
      importSummary({ added: 0, existing: 2, overLimit: 5, found: 7 }),
    ).toBe(
      'No bookmarks were added. 2 were already in your bookmarks. 5 were left out: Ariadne keeps at most 2,000 bookmarks.',
    );
  });
});

describe('Settings › Browser bookmark import', () => {
  it('imports from the chosen browser and says what it did', async () => {
    let finish: (result: BookmarkImportResult) => void = () => undefined;
    const t = setUp(
      [[CHROME, EDGE]],
      () => new Promise((resolve) => (finish = resolve)),
    );
    t.part.show?.();
    await settle();
    const picker = t.root.querySelector<HTMLButtonElement & { value: string }>(
      '#browser-bookmark-source',
    )!;
    expect(picker.value).toBe('chrome:Default');
    picker.value = 'edge:Default';
    t.find('Import')!.click();
    expect(t.find('Importing…')).toBeDefined();
    // A second press while it runs starts nothing.
    t.find('Importing…')!.click();
    t.find('Import from a file…')!.click();
    expect(t.api.importBookmarks.mock.calls).toEqual([['edge:Default']]);
    finish({ added: 2, existing: 0, overLimit: 0, found: 2 });
    await settle();
    expect(t.find('Import')).toBeDefined();
    expect(t.root.querySelector('[role="status"]')!.textContent).toBe(
      'Added 2 bookmarks.',
    );
  });

  it('offers only a file when no browser is found, and keeps quiet when none is picked', async () => {
    const t = setUp([[]], () => Promise.resolve(null));
    t.part.show?.();
    await settle();
    expect(t.root.querySelector<HTMLElement>('.settings-field')!.hidden).toBe(
      true,
    );
    expect(t.root.textContent).toContain(
      'Chrome and Edge aren’t on this computer',
    );
    t.find('Import from a file…')!.click();
    await settle();
    expect(t.api.importBookmarks).toHaveBeenCalledWith('file');
    expect(t.root.querySelector('[role="status"]')!.textContent).toBe('');
  });

  it('shows why an import failed', async () => {
    const t = setUp([[CHROME]], () =>
      Promise.reject(
        new Error(
          "Error invoking remote method 'ariadne:import-bookmarks': Error: That file isn’t a bookmarks file.",
        ),
      ),
    );
    t.part.show?.();
    await settle();
    t.find('Import from a file…')!.click();
    await settle();
    const alert = t.root.querySelector<HTMLElement>('[role="alert"]')!;
    expect(alert.hidden).toBe(false);
    expect(alert.textContent).toBe('That file isn’t a bookmarks file.');
  });

  it('keeps the choice when the browsers are looked for again', async () => {
    const t = setUp(
      [
        [CHROME, EDGE],
        [EDGE, CHROME],
      ],
      () => Promise.resolve(null),
    );
    t.part.show?.();
    await settle();
    const picker = t.root.querySelector<HTMLButtonElement & { value: string }>(
      '#browser-bookmark-source',
    )!;
    picker.value = 'edge:Default';
    t.part.show?.();
    await settle();
    expect(picker.value).toBe('edge:Default');
  });
});
