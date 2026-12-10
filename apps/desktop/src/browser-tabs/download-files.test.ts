import { describe, expect, it } from 'vitest';
import {
  freeFileName,
  isRunnable,
  MAX_FILE_NAME,
  safeFileName,
} from './download-files.ts';

describe('safeFileName', () => {
  it('keeps ordinary names', () => {
    expect(safeFileName('report.pdf')).toBe('report.pdf');
    expect(safeFileName('Été 2026 (final).docx')).toBe('Été 2026 (final).docx');
    expect(safeFileName('.env')).toBe('.env');
  });

  it('takes out folders and characters systems refuse', () => {
    expect(safeFileName('../../evil.sh')).toBe('.._.._evil.sh');
    expect(safeFileName('C:\\Windows\\x.dll')).toBe('C__Windows_x.dll');
    expect(safeFileName('a<b>c:d"e|f?g*h\u0001.txt')).toBe(
      'a_b_c_d_e_f_g_h_.txt',
    );
  });

  it('names an empty or dots-only name "download"', () => {
    for (const name of ['', '   ', '.', '..', '...']) {
      expect(safeFileName(name)).toBe('download');
    }
  });

  it('drops trailing dots and spaces and avoids device names', () => {
    expect(safeFileName('photo.jpg. . ')).toBe('photo.jpg');
    expect(safeFileName('CON')).toBe('_CON');
    expect(safeFileName('com1.txt')).toBe('_com1.txt');
    expect(safeFileName('console.log')).toBe('console.log');
  });

  it('shortens long names but keeps the extension', () => {
    const name = safeFileName(`${'a'.repeat(500)}.tar.gz`);
    expect([...name]).toHaveLength(MAX_FILE_NAME);
    expect(name.endsWith('a.tar.gz')).toBe(true);
    const wide = safeFileName(`${'😀'.repeat(300)}.pdf`);
    expect([...wide]).toHaveLength(MAX_FILE_NAME);
    expect(wide.endsWith('.pdf')).toBe(true);
  });
});

describe('freeFileName', () => {
  it('numbers the name until one is free', () => {
    const taken = new Set(['report.pdf', 'report (1).pdf']);
    expect(freeFileName('report.pdf', (name) => taken.has(name))).toBe(
      'report (2).pdf',
    );
    expect(freeFileName('notes', () => false)).toBe('notes');
    expect(freeFileName('notes', (name) => name === 'notes')).toBe('notes (1)');
    expect(freeFileName('a.tar.gz', (name) => name === 'a.tar.gz')).toBe(
      'a (1).tar.gz',
    );
    expect(freeFileName('.env', (name) => name === '.env')).toBe('.env (1)');
  });

  it('falls back to the time when every number is taken', () => {
    expect(
      freeFileName(
        'x.zip',
        () => true,
        () => 42,
      ),
    ).toBe('x (42).zip');
  });
});

describe('isRunnable', () => {
  it('spots programs, installers and scripts', () => {
    for (const name of [
      'setup.EXE',
      'a.msi',
      'run.sh',
      'x.ps1',
      'b.bat',
      'disk.iso',
      'help.chm',
      'go.terminal',
      'build.py',
      'site.webloc',
      'store.appinstaller',
    ]) {
      expect(isRunnable(name)).toBe(true);
    }
    for (const name of ['a.pdf', 'b.zip', 'c.png', 'README', 'exe']) {
      expect(isRunnable(name)).toBe(false);
    }
  });
});
