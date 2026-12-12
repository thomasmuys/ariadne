import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { openDatabase } from '../db/index.ts';
import { migrationsBefore } from '../test-migrations.ts';
import { CalendarStore } from './store.ts';

it('indexes a saved calendar and groups its occurrences before the first sync', () => {
  const dir = mkdtempSync(join(tmpdir(), 'calendar-search-'));
  const path = join(dir, 'workspace.sqlite');
  const old = openDatabase(path, {
    migrationsFolder: migrationsBefore(dir, '0112_calendar_series'),
  });
  try {
    const { id } = new CalendarStore(old.db).add('');
    const insert = old.db.$client.prepare(
      `INSERT INTO calendar_events
       (calendar_id, id, title, location, all_day, start, end)
       VALUES (?, ?, 'Review', 'Studio', ?, ?, ?)`,
    );
    for (const day of ['2026-12-14', '2026-12-15']) {
      const start = day + 'T09:00:00.000Z';
      const end = day + 'T10:00:00.000Z';
      insert.run(id, 'team/art/' + day, 1, day, '2026-12-16');
      insert.run(id, 'team/design/' + day + 'T09:00:00', 0, start, end);
      insert.run(id, 'team/ui/' + day + 'T09:00:00Z', 0, start, end);
    }
    insert.run(id, 'team/one', 1, '2026-12-17', '2026-12-18');
    insert.run(id, 'team/two', 1, '2026-12-18', '2026-12-19');
    old.close();
    const upgraded = openDatabase(path);
    try {
      const store = new CalendarStore(
        upgraded.db,
        () => new Date('2026-12-12'),
      );
      const hits = store.search({ query: 'studio', limit: 10 });
      expect(hits.map((hit) => hit.id).sort()).toEqual([
        'team/art/2026-12-14',
        'team/design/2026-12-14T09:00:00',
        'team/one',
        'team/two',
        'team/ui/2026-12-14T09:00:00Z',
      ]);
    } finally {
      upgraded.close();
    }
  } finally {
    old.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
