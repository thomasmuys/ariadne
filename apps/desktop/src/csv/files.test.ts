import { MAX_CSV_BYTES } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { decodeCsv, readCsv, savedCsv, TOO_BIG } from './files.ts';

/* CSV files for databases' import and export (#914). */

const files = (size: number, text = 'a,b\n1,2\n') => ({
  size: () => Promise.resolve(size),
  read: () => Promise.resolve(new TextEncoder().encode(text)),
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
        size: () => Promise.resolve(2 * MAX_CSV_BYTES + 1),
        read: () => Promise.reject(new Error('read anyway')),
      }),
    ).rejects.toThrow(TOO_BIG);
    await expect(
      // Few characters, but more bytes than a message to the host holds.
      readCsv('/tmp/big.csv', files(10, 'é'.repeat(MAX_CSV_BYTES / 2 + 1))),
    ).rejects.toThrow(TOO_BIG);
  });

  it('reads UTF-8, UTF-16 with its mark, and Windows-1252', () => {
    expect(decodeCsv(new TextEncoder().encode('Café'))).toBe('Café');
    expect(decodeCsv(new Uint8Array([0xff, 0xfe, 0x43, 0, 0xe9, 0]))).toBe(
      'Cé',
    );
    // Café as Excel on Windows saves it.
    expect(decodeCsv(new Uint8Array([0x43, 0x61, 0x66, 0xe9]))).toBe('Café');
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
