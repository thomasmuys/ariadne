import type { NewTabSites } from '@ariadne/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { startHost, type RunningHost } from '../server.ts';
import { connectClient, result } from '../test-client.ts';
import { createHostToken } from '../token.ts';
import { suggestions } from './history-rpc.ts';

const TOKEN = createHostToken();
let host: RunningHost | undefined;

afterEach(async () => {
  await host?.close();
  host = undefined;
});

describe('history and bookmarks over RPC', () => {
  it('records visits, suggests sites and tells other clients about bookmarks', async () => {
    host = await startHost({ token: TOKEN, databasePath: ':memory:', port: 0 });
    const app = await connectClient(host.url, TOKEN);
    const other = await connectClient(host.url, TOKEN);

    expect(
      await app.call('browserHistory.record', {
        profile: 'personal',
        url: 'https://godotengine.org/',
        title: 'Godot Engine',
        navigated: true,
      }),
    ).toMatchObject({ result: { recorded: true } });
    expect(
      await app.call('browserHistory.record', {
        profile: 'personal',
        url: 'file:///etc/passwd',
        title: '',
        navigated: true,
      }),
    ).toMatchObject({ error: { code: 'invalid_params' } });

    const bookmark = result<{ id: string }>(
      await app.call('bookmarks.add', {
        url: 'https://docs.godotengine.org/',
        title: 'Godot Docs',
      }),
    );
    await app.call('bookmarks.add', {
      url: 'https://docs.godotengine.org/',
      title: 'Godot Docs',
    });
    expect(result(await app.call('bookmarks.list'))).toEqual([
      {
        id: bookmark.id,
        url: 'https://docs.godotengine.org/',
        title: 'Godot Docs',
        createdAt: expect.any(String),
      },
    ]);

    expect(
      result(await app.call('browserHistory.suggest', { query: 'godot' })),
    ).toEqual([
      {
        url: 'https://docs.godotengine.org/',
        title: 'Godot Docs',
        bookmarked: true,
      },
      {
        url: 'https://godotengine.org/',
        title: 'Godot Engine',
        bookmarked: false,
        profile: 'personal',
        visitedAt: expect.any(String),
      },
    ]);

    expect(
      result(
        await app.call('bookmarks.remove', {
          url: 'https://docs.godotengine.org/',
        }),
      ),
    ).toEqual({ removed: true });
    expect(
      result(
        await app.call('browserHistory.clear', {
          profile: 'personal',
          range: 'all',
        }),
      ),
    ).toEqual({ removed: 1 });
    expect(
      result(await app.call('browserHistory.list', { profile: 'personal' })),
    ).toEqual([]);

    await other.call('health');
    // Added once (the same title again changes nothing), then removed.
    expect(
      other.events.filter((event) => event.event === 'bookmarks.changed'),
    ).toHaveLength(2);
  });

  it('imports bookmarks and tells every client, the one that asked too', async () => {
    host = await startHost({ token: TOKEN, databasePath: ':memory:', port: 0 });
    const app = await connectClient(host.url, TOKEN);
    expect(
      result(
        await app.call('bookmarks.import', {
          bookmarks: [
            { url: 'https://godotengine.org/', title: 'Godot Engine' },
            { url: 'https://godotengine.org/', title: 'Godot again' },
          ],
        }),
      ),
    ).toEqual({ added: 1, existing: 0, overLimit: 0 });
    expect(
      await app.call('bookmarks.import', {
        bookmarks: [{ url: 'javascript:alert(1)', title: 'Not a site' }],
      }),
    ).toMatchObject({ error: { code: 'invalid_params' } });
    await app.call('health');
    expect(
      app.events.filter((event) => event.event === 'bookmarks.changed'),
    ).toHaveLength(1);
  });

  it('shows a new tab its sites, removes and restores them, and tells other clients', async () => {
    host = await startHost({ token: TOKEN, databasePath: ':memory:', port: 0 });
    const app = await connectClient(host.url, TOKEN);
    const other = await connectClient(host.url, TOKEN);
    const url = 'https://godotengine.org/';
    await app.call('browserHistory.record', {
      profile: 'personal',
      url,
      title: 'Godot Engine',
      navigated: true,
    });
    const icon = { type: 'image/png', data: 'iVBORw0KGgo=' };
    expect(
      result(await app.call('browserHistory.recordIcon', { url, icon })),
    ).toEqual({ recorded: true });
    expect(
      await app.call('browserHistory.recordIcon', {
        url,
        icon: { type: 'text/html', data: 'PGI+' },
      }),
    ).toMatchObject({ error: { code: 'invalid_params' } });

    const newTab = (closedOrigins?: string[]) =>
      app
        .call('browserHistory.newTab', { profile: 'personal', closedOrigins })
        .then((answer) => result<NewTabSites>(answer));
    expect(await newTab()).toEqual({
      topSites: [
        {
          origin: 'https://godotengine.org',
          url,
          title: 'Godot Engine',
          visits: 1,
          icon,
        },
      ],
      removed: 0,
      bookmarks: [],
      closedIcons: {},
    });

    await app.call('browserHistory.removeTopSite', { url });
    const closed = ['https://godotengine.org', 'https://unknown.example'];
    expect(await newTab(closed)).toEqual({
      topSites: [],
      removed: 1,
      bookmarks: [],
      closedIcons: { 'https://godotengine.org': icon },
    });
    await app.call('browserHistory.restoreTopSites', { urls: [url] });
    expect(await newTab()).toMatchObject({ removed: 0 });

    // Clearing history forgets the site's icon and that it was removed.
    await app.call('browserHistory.removeTopSite', { url });
    await app.call('browserHistory.clear', {
      profile: 'personal',
      range: 'all',
    });
    await app.call('browserHistory.record', {
      profile: 'personal',
      url,
      title: '',
      navigated: true,
    });
    expect(await newTab()).toMatchObject({
      topSites: [{ origin: 'https://godotengine.org', visits: 1 }],
      removed: 0,
    });
    expect((await newTab()).topSites[0]?.icon).toBeUndefined();
    expect((await newTab(closed)).closedIcons).toEqual({});

    await other.call('health');
    expect(
      other.events.filter((event) => event.event === 'topSites.changed'),
    ).toHaveLength(4);
    // Clearing history tells the asking client too: its new tab may show them.
    expect(
      app.events.filter((event) => event.event === 'topSites.changed'),
    ).toHaveLength(1);
  });
});

describe('suggestions', () => {
  it('puts bookmarks first and lists a bookmarked page once', () => {
    const visited = {
      url: 'https://a.example/',
      title: 'A',
      profile: 'p-work',
      visitedAt: '2026-12-09T10:00:00.000Z',
    };
    expect(
      suggestions(
        [
          {
            id: '5b0c3f5e-3f4c-4a55-9b7e-4a0f3b1a2c3d',
            url: 'https://a.example/',
            title: 'A bookmark',
            createdAt: '2026-12-01T10:00:00.000Z',
          },
        ],
        [visited, { ...visited, url: 'https://b.example/', title: 'B' }],
        2,
      ),
    ).toEqual([
      {
        url: 'https://a.example/',
        title: 'A bookmark',
        bookmarked: true,
        profile: 'p-work',
        visitedAt: '2026-12-09T10:00:00.000Z',
      },
      {
        url: 'https://b.example/',
        title: 'B',
        bookmarked: false,
        profile: 'p-work',
        visitedAt: '2026-12-09T10:00:00.000Z',
      },
    ]);
  });
});
