import { MAX_CSV_CHARS } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { MAX_CSV_BYTES, readCsv, savedCsv, TOO_BIG } from './files.ts';

/* CSV files for databases' import and export (#914). */

const files = (size: number, text = 'a,b\n1,2\n') => ({
  size: () => Promise.resolve(size),
  read: () => Promise.resolve(text),
});

describe('CSV files', () => {
  it('reads one, named by its file without the extension', async () => {
    await expect(readCsv('/tmp/My books.csv', files(8))).resolves.toEqual({
      name: 'My books',
      text: 'a,b\n1,2\n',
    });
  });

  it('refuses one too big before reading it, or once read', async () => {
    await expect(
      readCsv('/tmp/big.csv', {
        size: () => Promise.resolve(MAX_CSV_BYTES + 1),
        read: () => Promise.reject(new Error('read anyway')),
      }),
    ).rejects.toThrow(TOO_BIG);
    await expect(
      readCsv('/tmp/big.csv', files(10, 'x'.repeat(MAX_CSV_CHARS + 1))),
    ).rejects.toThrow(TOO_BIG);
  });

  it('saves text with a byte-order mark, under a bare file name', () => {
    expect(savedCsv({ fileName: '../../Books.csv', text: 'a\r\n' })).toEqual({
      fileName: 'Books.csv',
      text: '﻿a\r\n',
    });
    expect(() => savedCsv({ fileName: 3, text: '' })).toThrow(
      'Nothing to save',
    );
    expect(() => savedCsv(undefined)).toThrow('Nothing to save');
  });
});
