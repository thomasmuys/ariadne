import { describe, expect, it } from 'vitest';
import {
  overallPercent,
  parseDownloadAction,
  type Download,
} from './downloads.ts';

const download = (change: Partial<Download>): Download => ({
  id: 'd-1',
  name: 'a.pdf',
  status: 'progressing',
  received: 0,
  total: 100,
  canOpen: true,
  ...change,
});

describe('parseDownloadAction', () => {
  it('accepts what a window sends', () => {
    for (const type of ['open', 'show', 'resume', 'cancel', 'remove']) {
      expect(parseDownloadAction({ type, id: 'd-1' })).toEqual({
        type,
        id: 'd-1',
      });
    }
    for (const type of ['clear', 'choose-folder', 'default-folder']) {
      expect(parseDownloadAction({ type, id: 'ignored' })).toEqual({ type });
    }
  });

  it('refuses anything else', () => {
    for (const value of [
      null,
      'open',
      { type: 'open' },
      { type: 'open', id: '' },
      { type: 'open', id: 'x'.repeat(65) },
      { type: 'open', id: 7 },
      { type: 'delete', id: 'd-1' },
      { type: 'open-path', path: '/etc/passwd' },
    ]) {
      expect(parseDownloadAction(value)).toBeUndefined();
    }
  });
});

describe('overallPercent', () => {
  it('adds up the downloads on their way', () => {
    expect(
      overallPercent([
        download({ received: 50 }),
        download({ id: 'd-2', status: 'paused', received: 0, total: 300 }),
        download({ id: 'd-3', status: 'done', received: 10, total: 10 }),
      ]),
    ).toBe(12);
  });

  it('is unknown with nothing on its way or a size missing', () => {
    expect(overallPercent([download({ status: 'done' })])).toBeUndefined();
    expect(overallPercent([download({ total: 0 })])).toBeUndefined();
  });

  it('stays under 100 until the downloads finish', () => {
    expect(overallPercent([download({ received: 100 })])).toBe(99);
  });
});
