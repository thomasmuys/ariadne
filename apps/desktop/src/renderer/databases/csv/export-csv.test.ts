import type { Page } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import type { Shell } from '../../shell.ts';
import { exportCsv } from './export-csv.ts';

/* Export view as CSV (#914). */

const BUGS = { id: '10000000-0000-4000-8000-000000000001', title: 'Bugs' };
const VIEW = '10000000-0000-4000-8000-000000000002';

function setup(saved: boolean) {
  const calls: unknown[] = [];
  const notices: string[] = [];
  const file = { fileName: 'Bugs - Open.csv', text: 'Title\r\nCrash\r\n' };
  const shell = {
    saveAll: () => Promise.resolve(true),
    api: {
      call: (method: string, params: unknown) => {
        calls.push([method, params]);
        return Promise.resolve(file);
      },
      saveCsv: (asked: unknown) => {
        calls.push(['saveCsv', asked]);
        return Promise.resolve(saved);
      },
    },
    showNotice: (text: string) => notices.push(text),
  } as unknown as Shell;
  return { shell, calls, notices, file };
}

describe('exporting a view as CSV', () => {
  it('saves the view’s rows where the user chooses, and says so', async () => {
    const t = setup(true);
    await exportCsv(t.shell, BUGS as Page, VIEW);
    expect(t.calls).toEqual([
      ['databases.exportCsv', { databaseId: BUGS.id, viewId: VIEW }],
      ['saveCsv', t.file],
    ]);
    expect(t.notices).toEqual(['Exported Bugs - Open.csv.']);
  });

  it('says nothing when the user cancels', async () => {
    const t = setup(false);
    await exportCsv(t.shell, BUGS as Page, undefined);
    expect(t.calls[0]).toEqual([
      'databases.exportCsv',
      { databaseId: BUGS.id },
    ]);
    expect(t.notices).toEqual([]);
  });
});
