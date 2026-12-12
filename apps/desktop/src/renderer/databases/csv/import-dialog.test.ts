// @vitest-environment happy-dom
import type { CsvPreview } from '@ariadne/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import type { Picker } from '../../picker/picker.ts';
import { CsvImportDialog, type CsvChoice } from './import-dialog.ts';

/* The Import CSV dialog (#914). */

const PREVIEW: CsvPreview = {
  columns: [
    { name: 'Book', type: 'text', samples: ['Dune', 'Emma'] },
    { name: 'Pages', type: 'number', samples: ['412', '474'] },
    { name: 'Shelf', type: 'select', samples: [] },
  ],
  rows: 2,
  leftOut: 0,
};

function setup() {
  const dialog = new CsvImportDialog();
  const opener = document.createElement('button');
  document.body.replaceChildren(opener, dialog.element);
  opener.focus();
  const asked: CsvChoice[] = [];
  let answer: { resolve(): void; reject(error: Error): void } | undefined;
  dialog.open('books', PREVIEW, (choice) => {
    asked.push(choice);
    return new Promise<void>((resolve, reject) => {
      answer = { resolve, reject };
    });
  });
  const find = <T extends HTMLElement>(selector: string) =>
    dialog.element.querySelector<T>(selector)!;
  const importButton = () =>
    [...dialog.element.querySelectorAll('button')].find((b) =>
      b.textContent?.startsWith('Import'),
    )!;
  const settle = () => new Promise((resolve) => setTimeout(resolve));
  return {
    dialog,
    opener,
    asked,
    find,
    importButton,
    settle,
    answer: () => answer!,
  };
}

afterEach(() => document.body.replaceChildren());

describe('the Import CSV dialog', () => {
  it('shows the name, the rows and each column with its guessed type', () => {
    const t = setup();
    expect(t.find<HTMLInputElement>('#csv-name').value).toBe('books');
    expect(document.activeElement?.id).toBe('csv-name');
    expect(t.find('.csv-import-summary').textContent).toBe(
      '2 rows. “Book” becomes the rows’ titles; choose a type for each other column.',
    );
    const lines = [
      ...t.dialog.element.querySelectorAll('.csv-import-column'),
    ].map((line) => line.textContent);
    expect(lines).toEqual(['PagesNumber412 · 474', 'ShelfSelectEmpty']);
  });

  it('imports with the types chosen, busy until it is done', async () => {
    const t = setup();
    t.find<HTMLInputElement>('#csv-name').value = ' My books ';
    const shelf = t.dialog.element.querySelectorAll<Picker>(
      '.csv-import-column .picker',
    )[1]!;
    shelf.value = 'skip';
    t.importButton().click();

    expect(t.asked).toEqual([{ title: 'My books', types: ['number', null] }]);
    expect(t.importButton().textContent).toBe('Importing…');
    expect(t.importButton().disabled).toBe(true);
    t.importButton().click();
    expect(t.asked).toHaveLength(1);
    // Escape waits for the import, which opens the new database.
    t.find('#csv-name').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    expect(t.dialog.showing).toBe(true);

    t.answer().resolve();
    await t.settle();
    expect(t.dialog.showing).toBe(false);
  });

  it('says why an import failed and stays open to try again', async () => {
    const t = setup();
    t.importButton().click();
    t.answer().reject(new Error('This database is full.'));
    await t.settle();
    expect(t.dialog.showing).toBe(true);
    expect(t.find('.csv-import-problem').textContent).toBe(
      'This database is full.',
    );
    expect(t.importButton().disabled).toBe(false);
    expect(document.activeElement).toBe(t.importButton());
  });

  it('closes on Escape, focus back where it was', () => {
    const t = setup();
    t.find('#csv-name').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    expect(t.dialog.showing).toBe(false);
    expect(document.activeElement).toBe(t.opener);
  });
});
