import type { WebContents } from 'electron';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FakeContents } from './test-fixtures/fake-page.ts';
import {
  PDF_TIMEOUT_MS,
  pdfName,
  pdfSaver,
  pdfPageSize,
  printPage,
  savePageAsPdf,
  type SaveFile,
} from './tab-print.ts';

// The fake stands in for the few parts of Electron's types used here.
const asContents = (fake: FakeContents) => fake as unknown as WebContents;

/** A `save` that makes the file at once and keeps what it got. */
function saver() {
  const saved: { name: string; data?: Uint8Array; error?: unknown }[] = [];
  const save: SaveFile = async (name, make) => {
    const entry: (typeof saved)[number] = { name };
    saved.push(entry);
    try {
      entry.data = await make();
    } catch (error) {
      entry.error = error;
    }
  };
  return { saved, save };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('pdfName', () => {
  it('names the file after the page title', () => {
    expect(pdfName('  Release notes ', 'https://a.com/x')).toBe(
      'Release notes.pdf',
    );
  });

  it('uses the site when the page has no title of its own', () => {
    expect(pdfName('', 'https://www.example.com/a')).toBe(
      'www.example.com.pdf',
    );
    expect(pdfName('https://a.com/x', 'https://a.com/x')).toBe('a.com.pdf');
    expect(pdfName('', 'about:blank')).toBe('page.pdf');
  });

  it('adds .pdf once, also to a PDF the tab shows', () => {
    expect(pdfName('report.PDF', 'https://a.com/report.pdf')).toBe(
      'report.pdf',
    );
  });
});

describe('pdfPageSize', () => {
  it('uses Letter where people print on it and A4 elsewhere', () => {
    expect(pdfPageSize('US')).toBe('Letter');
    expect(pdfPageSize('ca')).toBe('Letter');
    expect(pdfPageSize('BE')).toBe('A4');
    expect(pdfPageSize('')).toBe('A4');
  });
});

describe('printPage', () => {
  it('opens the print dialog and says nothing when it is cancelled', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const page = new FakeContents();
    page.printResult = [false, 'Print job canceled'];
    printPage(asContents(page));
    expect(page.menuCalls).toEqual(['print:true']);
    expect(warn).not.toHaveBeenCalled();
    page.printResult = [false, 'Print job failed'];
    printPage(asContents(page));
    expect(warn).toHaveBeenCalledWith(
      'Could not print the page',
      'Print job failed',
    );
  });
});

describe('savePageAsPdf', () => {
  it('saves the page as a PDF on the country’s paper', async () => {
    const page = new FakeContents();
    page.title = 'Notes';
    page.url = 'https://a.com/notes';
    const { saved, save } = saver();
    await savePageAsPdf(asContents(page), save, 'BE');
    expect(saved).toEqual([
      { name: 'Notes.pdf', data: new Uint8Array([37, 80, 68, 70]) },
    ]);
    expect(page.pdfOptions).toEqual([
      {
        pageSize: 'A4',
        printBackground: true,
        generateDocumentOutline: true,
      },
    ]);
  });

  it('fails when the tab closed or the page never answers', async () => {
    const page = new FakeContents();
    page.destroyed = true;
    const { saved, save } = saver();
    await savePageAsPdf(asContents(page), save, 'US');
    expect(saved[0]?.error).toEqual(new Error('The tab closed.'));

    vi.useFakeTimers();
    const hung = new FakeContents();
    hung.pdf = new Promise(() => undefined);
    const saving = savePageAsPdf(asContents(hung), save, 'US');
    await vi.advanceTimersByTimeAsync(PDF_TIMEOUT_MS);
    await saving;
    expect(saved[1]?.error).toEqual(new Error('The page took too long.'));
  });
});

describe('pdfSaver', () => {
  it('saves only the user’s tabs, one PDF at a time per tab', async () => {
    const page = new FakeContents();
    page.title = 'Notes';
    const agents = new FakeContents();
    const names: string[] = [];
    let done!: () => void;
    const savePdf = pdfSaver({
      isUsersTab: (contents) => contents !== asContents(agents),
      save: (name) => {
        names.push(name);
        return new Promise((resolve) => (done = resolve));
      },
      country: () => 'BE',
    });
    savePdf(asContents(agents));
    savePdf(asContents(page));
    savePdf(asContents(page));
    expect(names).toEqual(['Notes.pdf']);
    done();
    await vi.waitFor(() => {
      savePdf(asContents(page));
      expect(names).toEqual(['Notes.pdf', 'Notes.pdf']);
    });
  });
});
