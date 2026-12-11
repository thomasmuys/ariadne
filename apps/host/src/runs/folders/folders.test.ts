import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../../db/index.ts';
import { PageStore } from '../../pages.ts';
import { ProjectStore } from '../../projects.ts';
import { TaskStore } from '../../tasks/store.ts';
import { RunError } from '../run-error.ts';
import { checkFolder, folderFor, refuseArchived } from './folders.ts';

let database: OpenedDatabase;
let projects: ProjectStore;
let folder: string;

beforeEach(() => {
  database = openDatabase(':memory:');
  projects = new ProjectStore(
    database.db,
    new PageStore(database.db),
    new TaskStore(database.db),
  );
  folder = mkdtempSync(join(tmpdir(), 'ariadne-run-folder-'));
});
afterEach(async () => {
  await projects.folderChecks();
  database.close();
  rmSync(folder, { recursive: true, force: true });
});

describe('agent runs', () => {
  it('start and resume only in projects in use', async () => {
    const game = projects.create('Game', '', [folder]);
    expect(await folderFor(projects, game.id)).toBe(folder);
    projects.update(game.id, { archived: true });
    await expect(folderFor(projects, game.id)).rejects.toThrow(RunError);
    await expect(folderFor(projects, game.id)).rejects.toThrow(/archived/);
    await expect(
      checkFolder(projects, { projectId: game.id, folder } as never),
    ).rejects.toThrow(/archived/);
  });
});

describe('refuseArchived', () => {
  it('refuses only an archived project, at once', () => {
    const game = projects.create('Game', '', [folder]);
    expect(() => refuseArchived(projects, game.id)).not.toThrow();
    expect(() => refuseArchived(projects, null)).not.toThrow();
    projects.update(game.id, { archived: true });
    expect(() => refuseArchived(projects, game.id)).toThrow(RunError);
  });
});
