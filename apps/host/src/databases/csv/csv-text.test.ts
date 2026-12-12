import { MAX_CSV_CELL, MAX_CSV_ROWS } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { parseCsv, toCsv } from './csv-text.ts';

/* CSV text in and out (#914). */

describe('reading CSV', () => {
  it('reads quotes, doubled quotes, new lines in a field and CRLF', () => {
    const table = parseCsv(
      '﻿Name,Notes\r\n"Dune","A ""classic"", long"\r\nEmma,"two\nlines"\r\n\r\n',
    );
    expect(table).toEqual({
      header: ['Name', 'Notes'],
      rows: [
        ['Dune', 'A "classic", long'],
        ['Emma', 'two\nlines'],
      ],
      leftOut: 0,
    });
  });

  it('takes the semicolon or tab the header uses', () => {
    expect(parseCsv('a;b\n1,5;2').rows).toEqual([['1,5', '2']]);
    expect(parseCsv('a\tb\nx\ty').rows).toEqual([['x', 'y']]);
    expect(parseCsv('"a;b",c\n1,2').header).toEqual(['a;b', 'c']);
  });

  it('reads a quote inside a field as a character', () => {
    expect(parseCsv('a,b\nTV,27" screen\nDesk,oak\n').rows).toEqual([
      ['TV', '27" screen'],
      ['Desk', 'oak'],
    ]);
  });

  it('keeps empty fields, and ends an unclosed quote at the end', () => {
    expect(parseCsv('a,b,c\n,,\n"open').rows).toEqual([['', '', ''], ['open']]);
    expect(parseCsv('')).toEqual({ header: [], rows: [], leftOut: 0 });
  });

  it('caps cells, columns and rows', () => {
    const wide = Array.from({ length: 150 }, (_, i) => `c${i}`).join(',');
    expect(parseCsv(wide).header).toHaveLength(101);
    const long = parseCsv(`a\n${'x'.repeat(MAX_CSV_CELL + 50)}`);
    expect(long.rows[0]?.[0]).toHaveLength(MAX_CSV_CELL);
    const many = parseCsv(`a\n${'1\n'.repeat(MAX_CSV_ROWS + 3)}`);
    expect(many.rows).toHaveLength(MAX_CSV_ROWS);
    expect(many.leftOut).toBe(3);
  });
});

describe('writing CSV', () => {
  it('quotes what must be quoted and reads back the same', () => {
    const rows = [
      ['Title', 'Notes'],
      ['Dune', 'A "classic", long'],
      ['Emma', 'two\nlines'],
      [' padded ', ''],
    ];
    const csv = toCsv(rows);
    expect(csv).toBe(
      'Title,Notes\r\nDune,"A ""classic"", long"\r\nEmma,"two\nlines"\r\n" padded ",\r\n',
    );
    const read = parseCsv(csv);
    expect([read.header, ...read.rows]).toEqual(rows);
  });

  it('keeps a spreadsheet from running a formula, and reads it back', () => {
    const rows = [
      ['=HYPERLINK("x")'],
      ['-5'],
      ['@me'],
      ["'=kept"],
      ["'quoted"],
    ];
    const csv = toCsv([['a'], ...rows]);
    expect(csv).toBe(
      'a\r\n"\'=HYPERLINK(""x"")"\r\n-5\r\n\'@me\r\n\'\'=kept\r\n\'quoted\r\n',
    );
    expect(parseCsv(csv).rows).toEqual(rows);
  });
});
