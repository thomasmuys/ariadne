import { describe, expect, it } from 'vitest';
import { MAX_WATCHED_PAGES, PageWatch } from './page-watch.ts';

const updated = (id: string) =>
  ({
    type: 'event',
    event: 'page.updated',
    data: { id, update: 'AA==' },
  }) as const;
const changed = {
  type: 'event',
  event: 'pages.changed',
  data: { version: 1, trash: false },
} as const;

describe('PageWatch', () => {
  it('reports when the union of watched pages changes', () => {
    const watch = new PageWatch<string>();
    expect(watch.set('a', ['p1', 'p2'])).toBe(true);
    expect(watch.set('b', ['p2'])).toBe(false);
    expect(watch.ids()).toEqual(['p1', 'p2']);
    expect(watch.remove('a')).toBe(true);
    expect(watch.ids()).toEqual(['p2']);
    expect(watch.remove('b')).toBe(true);
    expect(watch.remove('b')).toBe(false);
  });

  it('caps the watched pages at what the host accepts', () => {
    const watch = new PageWatch<string>();
    const ids = Array.from({ length: 150 }, (_, i) => `p${i}`);
    watch.set('a', ids);
    expect(watch.ids()).toHaveLength(MAX_WATCHED_PAGES);
  });

  it('sends page updates only to windows with that page open', () => {
    const watch = new PageWatch<string>();
    watch.set('a', ['p1']);
    watch.set('b', ['p2']);
    watch.set('c', ['p1']);
    expect(watch.targets(updated('p1'))).toEqual(['a', 'c']);
    expect(watch.targets(updated('p1'), 'a')).toEqual(['c']);
    expect(watch.targets(changed, 'b')).toEqual(['a', 'c']);
  });

  it("turns one window's successful calls into events for the others", () => {
    expect(
      PageWatch.fromWindow('pages.update', { id: 'p1', update: 'AA==' }),
    ).toEqual(updated('p1'));
    // A suggestion taken with Ask AI is the assistant's in every window.
    expect(
      PageWatch.fromWindow('pages.update', {
        id: 'p1',
        update: 'AA==',
        by: 'ai',
      }),
    ).toEqual({
      type: 'event',
      event: 'page.updated',
      data: { id: 'p1', update: 'AA==', by: 'ai' },
    });
    // The host tells every client of tree and task changes itself.
    expect(PageWatch.fromWindow('pages.rename', { id: 'p1' })).toBeUndefined();
    expect(PageWatch.fromWindow('pages.load', { id: 'p1' })).toBeUndefined();
    expect(
      PageWatch.fromWindow(
        'pages.restore',
        { id: 'p1', versionId: 3 },
        { update: 'AA==', updatedAt: '2026-12-09T10:00:00.000Z' },
      ),
    ).toEqual(updated('p1'));
    // A change's answer holds every connection, which other windows show.
    const setup = { names: { claude: 'Work' }, added: [] };
    for (const [method, params] of [
      ['connections.rename', { id: 'claude', name: 'Work' }],
      ['connections.add', { harness: 'codex', name: 'Work' }],
      ['connections.remove', { id: 'codex-0a1b2c3d' }],
    ] as const)
      expect(PageWatch.fromWindow(method, params, setup)).toEqual({
        type: 'event',
        event: 'connections.changed',
        data: setup,
      });
    for (const method of [
      'tasks.move',
      'tasks.changeMany',
      'tasks.deleteMany',
      'tasks.emptyTrash',
    ] as const)
      expect(PageWatch.fromWindow(method, { ids: ['t1'] })).toBeUndefined();
    expect(
      PageWatch.fromWindow('tasks.update', { id: 't1', update: 'AA==' }),
    ).toEqual({
      type: 'event',
      event: 'task.updated',
      data: { id: 't1', update: 'AA==' },
    });
    expect(
      PageWatch.fromWindow('shortcuts.star', { kind: 'page', id: 'p1' }),
    ).toEqual({ type: 'event', event: 'shortcuts.changed', data: {} });
    expect(PageWatch.fromWindow('shortcuts.list', undefined)).toBeUndefined();
    expect(
      PageWatch.fromWindow('bookmarks.add', { url: 'https://a.example/' }),
    ).toEqual({ type: 'event', event: 'bookmarks.changed', data: {} });
    expect(
      PageWatch.fromWindow('browserHistory.clear', { profile: 'personal' }),
    ).toBeUndefined();
    expect(
      PageWatch.fromWindow('browserHistory.removeTopSite', {
        url: 'https://a.example/',
      }),
    ).toEqual({ type: 'event', event: 'topSites.changed', data: {} });
    expect(PageWatch.fromWindow('browserHistory.restoreTopSites', {})).toEqual({
      type: 'event',
      event: 'topSites.changed',
      data: {},
    });
    expect(PageWatch.fromWindow('savedViews.update', { id: 'v1' })).toEqual({
      type: 'event',
      event: 'savedViews.changed',
      data: {},
    });
    expect(PageWatch.fromWindow('savedViews.list', undefined)).toBeUndefined();
  });

  it('tells other windows about projects', () => {
    const projects = { type: 'event', event: 'projects.changed', data: {} };
    expect(
      PageWatch.fromWindow('projects.addFolder', { id: 'x', path: '/a' }),
    ).toEqual(projects);
    // The pages and tasks that leave a deleted project come from the host.
    expect(PageWatch.fromWindow('projects.delete', { id: 'x' })).toEqual(
      projects,
    );
    expect(PageWatch.fromWindow('projects.list', undefined)).toBeUndefined();
  });
});
