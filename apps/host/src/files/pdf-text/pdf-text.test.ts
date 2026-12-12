import { describe, expect, it } from 'vitest';
import { pdfText } from './pdf-text.ts';
import { testPdf } from '../test-pdf.ts';

describe('pdfText', () => {
  it('reads the text of every page, numbered', async () => {
    const read = await pdfText(testPdf(['Quarterly report', 'Revenue grew']), {
      maxChars: 10_000,
    });
    expect(read).toEqual({
      text: '[Page 1]\nQuarterly report\n\n[Page 2]\nRevenue grew',
      pages: 2,
      read: 2,
      cut: false,
    });
  });

  it('stops at the size it was given and says the text was cut', async () => {
    const read = await pdfText(testPdf(['a'.repeat(40), 'b'.repeat(40)]), {
      maxChars: 30,
    });
    expect(read).toMatchObject({ read: 1, cut: true });
    expect('text' in read && read.text.length).toBe(30);
  });

  it('says why a file that is not a real PDF has no text', async () => {
    const read = await pdfText(new TextEncoder().encode('%PDF-1.7 broken'), {
      maxChars: 1000,
    });
    expect(read).toEqual({ problem: expect.any(String) as string });
  });

  it('gives up on a PDF that takes too long', async () => {
    const read = await pdfText(testPdf(['slow']), {
      maxChars: 1000,
      timeoutMs: 1,
    });
    expect(read).toEqual({ problem: 'It took too long to read.' });
  });

  it('stops when asked to', async () => {
    const abort = new AbortController();
    const reading = pdfText(testPdf(['stopped']), {
      maxChars: 1000,
      signal: abort.signal,
    });
    abort.abort();
    expect(await reading).toEqual({ problem: 'Stopped before it was read.' });
  });
});
