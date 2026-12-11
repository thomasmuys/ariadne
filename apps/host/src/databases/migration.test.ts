import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../db/index.ts';
import { migrationsBefore } from '../test-migrations.ts';
import { SavedViewStore } from '../tasks/saved-views.ts';
import { TaskStore } from '../tasks/store.ts';

const PROJECT = '00000000-0000-4000-8000-000000000001';
const OTHER = '00000000-0000-4000-8000-000000000002';
const TASK = '00000000-0000-4000-8000-000000000011';
const ENGINE = '00000000-0000-4000-8000-000000000021';
const BUDGET = '00000000-0000-4000-8000-000000000022';
const GODOT = '00000000-0000-4000-8000-000000000031';
const UNITY = '00000000-0000-4000-8000-000000000032';
const VIEW = '00000000-0000-4000-8000-000000000041';
const ALL_VIEW = '00000000-0000-4000-8000-000000000042';
const AT = '2026-12-01T00:00:00.000Z';

const SETTINGS = {
  layout: 'table',
  filters: {
    priority: 'any',
    due: 'any',
    label: 'any',
    epic: 'any',
    sprint: 'any',
    field: `field:${ENGINE}=${GODOT}`,
    sort: 'manual',
    group: 'none',
  },
  table: { order: ['title', `field:${ENGINE}`], hidden: [] },
};

describe('the databases migration (0078, 0079)', () => {
  let dir: string | undefined;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  });

  /** A workspace an older build left, with custom fields and saved views. */
  function oldWorkspace(): string {
    dir = mkdtempSync(join(tmpdir(), 'ariadne-databases-'));
    const file = join(dir, 'workspace.db');
    const old = openDatabase(file, {
      migrationsFolder: migrationsBefore(dir, '0078_databases'),
    });
    const sqlite = old.db.$client;
    const project = sqlite.prepare(
      `INSERT INTO projects (id, name, position, created_at, updated_at) VALUES (?, ?, ?, '${AT}', '${AT}')`,
    );
    project.run(PROJECT, 'Game', 0);
    project.run(OTHER, 'Site', 1);
    sqlite
      .prepare(
        `INSERT INTO tasks (id, title, status, position, project_id, number, created_at, updated_at)
         VALUES (?, 'Pick an engine', 'todo', 0, ?, 1, '${AT}', '${AT}')`,
      )
      .run(TASK, PROJECT);
    const field = sqlite.prepare(
      `INSERT INTO custom_fields (id, project_id, name, type, choices, position, created_at)
       VALUES (?, ?, ?, ?, ?, ?, '${AT}')`,
    );
    field.run(
      ENGINE,
      PROJECT,
      'Engine',
      'choice',
      JSON.stringify([
        { id: GODOT, name: 'Godot' },
        { id: UNITY, name: 'Unity' },
      ]),
      0,
    );
    field.run(BUDGET, PROJECT, 'Budget', 'number', '[]', 1);
    const value = sqlite.prepare(
      'INSERT INTO task_field_values (task_id, field_id, value) VALUES (?, ?, ?)',
    );
    value.run(TASK, ENGINE, JSON.stringify(GODOT));
    value.run(TASK, BUDGET, JSON.stringify(1200));
    const view = sqlite.prepare(
      `INSERT INTO saved_views (id, project_id, name, settings, position, created_at)
       VALUES (?, ?, ?, ?, ?, '${AT}')`,
    );
    view.run(VIEW, PROJECT, 'Godot work', JSON.stringify(SETTINGS), 0);
    view.run(ALL_VIEW, null, 'Everything', JSON.stringify(SETTINGS), 0);
    old.close();
    return file;
  }

  it('moves custom fields, their values and saved views across with the same ids', () => {
    const opened = openDatabase(oldWorkspace());
    try {
      const tasks = new TaskStore(opened.db);
      expect(tasks.fields.list()).toEqual([
        {
          id: ENGINE,
          projectId: PROJECT,
          name: 'Engine',
          type: 'choice',
          choices: [
            { id: GODOT, name: 'Godot' },
            { id: UNITY, name: 'Unity' },
          ],
        },
        {
          id: BUDGET,
          projectId: PROJECT,
          name: 'Budget',
          type: 'number',
          choices: [],
        },
      ]);
      expect(tasks.get(TASK).fieldValues).toEqual({
        [ENGINE]: GODOT,
        [BUDGET]: 1200,
      });
      const views = new SavedViewStore(opened.db, () => {}).list();
      expect(views.map((view) => [view.id, view.projectId, view.name])).toEqual(
        [
          [ALL_VIEW, null, 'Everything'],
          [VIEW, PROJECT, 'Godot work'],
        ],
      );
      expect(views[1]?.settings).toEqual(SETTINGS);
      // A choice field is a select property now.
      const row = opened.db.$client
        .prepare('SELECT type, options FROM properties WHERE id = ?')
        .get(ENGINE) as { type: string; options: string };
      expect(row.type).toBe('select');
      expect(JSON.parse(row.options)).toEqual({
        choices: [
          { id: GODOT, name: 'Godot' },
          { id: UNITY, name: 'Unity' },
        ],
      });
      const old = opened.db.$client
        .prepare(
          "SELECT name FROM sqlite_master WHERE name IN ('custom_fields', 'task_field_values', 'saved_views')",
        )
        .all();
      expect(old).toEqual([]);
    } finally {
      opened.close();
    }
  });

  it('keeps the task views working on the moved fields', () => {
    const opened = openDatabase(oldWorkspace());
    try {
      const tasks = new TaskStore(opened.db);
      tasks.setFields(TASK, {
        fieldValues: { [ENGINE]: UNITY, [BUDGET]: null },
      });
      expect(tasks.get(TASK).fieldValues).toEqual({ [ENGINE]: UNITY });
      tasks.fields.update(ENGINE, { choices: [{ id: GODOT, name: 'Godot' }] });
      expect(tasks.get(TASK).fieldValues).toEqual({});
      tasks.fields.delete(BUDGET);
      expect(tasks.fields.list().map((field) => field.name)).toEqual([
        'Engine',
      ]);
    } finally {
      opened.close();
    }
  });
});
