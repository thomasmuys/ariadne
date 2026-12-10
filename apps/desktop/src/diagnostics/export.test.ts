import type { DiagnosticEntry } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { exportContents } from './export.ts';

const entry: DiagnosticEntry = {
  id: 'e1',
  at: '2026-12-10T10:00:00.000Z',
  level: 'warning',
  source: 'backups',
  message: 'backup failed',
  details: { 'error.code': 'EACCES', 'error.stack': 'at a\nat b' },
};
const at = new Date('2026-12-10T12:00:00.000Z');

describe('exportContents', () => {
  it('writes text, one entry after another with details indented', () => {
    expect(exportContents([entry], 'C:\\logs\\diag.txt', at)).toBe(
      [
        'Ariadne diagnostics, exported 2026-12-10T12:00:00.000Z: 1 entry, newest first.',
        '',
        '- 2026-12-10T10:00:00.000Z warning [backups] backup failed',
        '    error.code: EACCES',
        '    error.stack: at a',
        '      at b',
        '',
      ].join('\n'),
    );
  });

  it('writes JSON when the name ends in .json', () => {
    expect(JSON.parse(exportContents([entry], '/tmp/diag.JSON', at))).toEqual({
      exportedAt: '2026-12-10T12:00:00.000Z',
      entries: [entry],
    });
  });
});
