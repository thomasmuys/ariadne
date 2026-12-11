import type { HostEvent } from '@ariadne/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { addText } from '../page-edit.ts';
import { openWorkspace, type Workspace } from '../workspace.ts';
import { projectActivityFeature } from './rpc.ts';

let database: OpenedDatabase;
let workspace: Workspace;
let heard: HostEvent[];

beforeEach(() => {
  vi.useFakeTimers();
  database = openDatabase(':memory:');
  workspace = openWorkspace(database.db, { versionPauseMs: 1000 });
  heard = [];
});
afterEach(() => {
  database.close();
  vi.useRealTimers();
});

function edit(id: string) {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, workspace.pages.load(id));
  const before = Y.encodeStateVector(doc);
  addText(doc, 'More', 'end');
  workspace.pages.applyUpdate(id, Y.encodeStateAsUpdate(doc, before));
  doc.destroy();
  vi.advanceTimersByTime(1000);
}

describe('project activity feature', () => {
  it('tells every client when a page in a project saves a version', async () => {
    const feature = projectActivityFeature({
      workspace,
      clients: { broadcast: (event, to) => !to && heard.push(event) },
    });
    const project = workspace.projects.create('Game', '', []);
    const page = workspace.pages.create(null, 'Design', undefined, project.id);
    const loose = workspace.pages.create(null, 'Loose');
    edit(loose.id);
    expect(heard).toEqual([]);
    edit(page.id);
    expect(heard).toEqual([
      {
        type: 'event',
        event: 'projects.activity',
        data: { projectId: project.id },
      },
    ]);
    const answer = await feature.handlers['projects.activity'](
      { projectId: project.id, utcOffsetMinutes: 0 },
      // The handler reads no connection.
      undefined as never,
    );
    expect(answer.entries.map((entry) => entry.item)).toMatchObject([
      { kind: 'page', title: 'Design' },
    ]);
  });
});
