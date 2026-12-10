import { MAX_SAVED_VIEWS, type SavedViewSettings } from '@ariadne/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { startHost, type RunningHost } from '../server.ts';
import { connectClient, result } from '../test-client.ts';
import { createHostToken } from '../token.ts';

const TOKEN = createHostToken();
let host: RunningHost | undefined;

afterEach(async () => {
  await host?.close();
  host = undefined;
});

const BOARD: SavedViewSettings = {
  layout: 'board',
  filters: {
    priority: 'any',
    due: 'any',
    label: 'any',
    epic: 'any',
    sprint: 'current',
    field: 'any',
    sort: 'priority',
    group: 'none',
  },
  table: { order: ['key', 'title'], hidden: [] },
};

const TABLE: SavedViewSettings = {
  ...BOARD,
  layout: 'table',
  table: {
    order: ['title', 'key', 'field:6f1c2a52-8a43-4f3e-9d8e-0d7b0a7c4f11'],
    hidden: ['created'],
    sort: { column: 'due', direction: 'desc' },
  },
};

describe('saved views over RPC', () => {
  it('saves, renames, changes and deletes views, and tells other clients', async () => {
    host = await startHost({ token: TOKEN, databasePath: ':memory:', port: 0 });
    const app = await connectClient(host.url, TOKEN);
    const other = await connectClient(host.url, TOKEN);
    const project = result<{ id: string }>(
      await app.call('projects.create', { name: 'Game' }),
    );

    const bugs = result<{ id: string }>(
      await app.call('savedViews.create', {
        projectId: project.id,
        name: '  Bugs   this sprint ',
        settings: BOARD,
      }),
    );
    const writing = result<{ id: string }>(
      await app.call('savedViews.create', {
        projectId: project.id,
        name: 'Writing',
        settings: TABLE,
      }),
    );
    // All tasks keep views of their own, so the same name is free there.
    await app.call('savedViews.create', {
      projectId: null,
      name: 'Writing',
      settings: BOARD,
    });
    expect(
      await app.call('savedViews.create', {
        projectId: project.id,
        name: 'writing',
        settings: BOARD,
      }),
    ).toMatchObject({
      error: {
        code: 'bad_request',
        message: 'There is already a view named writing.',
      },
    });

    expect(
      await app.call('savedViews.update', {
        id: bugs.id,
        name: 'Bugs',
        settings: { ...BOARD, layout: 'list' },
      }),
    ).toMatchObject({ result: { name: 'Bugs', settings: { layout: 'list' } } });
    expect(
      await app.call('savedViews.update', { id: bugs.id, name: 'Writing' }),
    ).toMatchObject({ error: { code: 'bad_request' } });

    expect(result(await other.call('savedViews.list'))).toEqual([
      {
        id: expect.any(String),
        projectId: null,
        name: 'Writing',
        settings: BOARD,
      },
      {
        id: bugs.id,
        projectId: project.id,
        name: 'Bugs',
        settings: { ...BOARD, layout: 'list' },
      },
      {
        id: writing.id,
        projectId: project.id,
        name: 'Writing',
        settings: TABLE,
      },
    ]);

    expect(
      await app.call('savedViews.delete', { id: writing.id }),
    ).toMatchObject({ result: { deleted: writing.id } });
    expect(
      await app.call('savedViews.delete', { id: writing.id }),
    ).toMatchObject({ error: { message: 'View not found' } });
    // Three creates, one update and one delete; failed calls change nothing.
    expect(
      other.events.filter((event) => event.event === 'savedViews.changed'),
    ).toHaveLength(5);
    expect(
      app.events.filter((event) => event.event === 'savedViews.changed'),
    ).toHaveLength(0);

    // Deleting the project takes its views along.
    await app.call('projects.delete', { id: project.id });
    expect(result(await app.call('savedViews.list'))).toMatchObject([
      { projectId: null },
    ]);
    app.socket.close();
    other.socket.close();
  });

  it('refuses settings it cannot read and views of unknown projects', async () => {
    host = await startHost({ token: TOKEN, databasePath: ':memory:', port: 0 });
    const app = await connectClient(host.url, TOKEN);
    expect(
      await app.call('savedViews.create', {
        projectId: null,
        name: 'Odd',
        settings: { ...BOARD, layout: 'gantt' },
      }),
    ).toMatchObject({ error: { code: 'invalid_params' } });
    expect(
      await app.call('savedViews.create', {
        projectId: '6f1c2a52-8a43-4f3e-9d8e-0d7b0a7c4f11',
        name: 'Lost',
        settings: BOARD,
      }),
    ).toMatchObject({ error: { message: 'Project not found' } });
    expect(
      await app.call('savedViews.create', {
        projectId: null,
        name: '   ',
        settings: BOARD,
      }),
    ).toMatchObject({ error: { code: 'invalid_params' } });
    // An update must change something.
    const kept = result<{ id: string }>(
      await app.call('savedViews.create', {
        projectId: null,
        name: 'View 0',
        settings: BOARD,
      }),
    );
    expect(await app.call('savedViews.update', { id: kept.id })).toMatchObject({
      error: { code: 'invalid_params' },
    });
    // At most MAX_SAVED_VIEWS per project.
    for (let n = 1; n < MAX_SAVED_VIEWS; n++) {
      await app.call('savedViews.create', {
        projectId: null,
        name: `View ${n}`,
        settings: BOARD,
      });
    }
    expect(
      await app.call('savedViews.create', {
        projectId: null,
        name: 'One too many',
        settings: BOARD,
      }),
    ).toMatchObject({
      error: {
        message: `A project can keep ${MAX_SAVED_VIEWS} views. Delete one first.`,
      },
    });
    app.socket.close();
  });
});
