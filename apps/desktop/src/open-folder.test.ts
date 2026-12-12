import type { Project } from '@ariadne/contracts';
import { describe, expect, it, vi } from 'vitest';
import { isBundle, openLinkedFolder } from './open-folder.ts';

const project: Project = {
  id: '00000000-0000-4000-a000-000000000001',
  name: 'Game',
  icon: '',
  color: null,
  pinned: false,
  position: 0,
  folders: [{ path: '/work/game', missing: false }],
  ai: null,
  identityId: null,
  cloudRuns: false,
  codexCloudRuns: false,
  archivedAt: null,
  createdAt: '2026-12-09T00:00:00.000Z',
  updatedAt: '2026-12-09T00:00:00.000Z',
};

function deps(over: Partial<Parameters<typeof openLinkedFolder>[1]> = {}) {
  return {
    listProjects: async () => [project],
    sharedFolder: async (): Promise<string | null> => '/docs/Ariadne/Game',
    isDirectory: vi.fn<(path: string) => Promise<boolean>>(async () => true),
    realpath: vi.fn(async (path: string) => path),
    openPath: vi.fn<(path: string) => Promise<string>>(async () => ''),
    showItemInFolder: vi.fn<(path: string) => void>(),
    ...over,
  };
}

describe('openLinkedFolder', () => {
  it('opens a folder a project links', async () => {
    const d = deps();
    await openLinkedFolder('/work/game', d);
    expect(d.openPath).toHaveBeenCalledWith('/work/game');
  });

  it('opens a project’s shared folder', async () => {
    const d = deps();
    await openLinkedFolder('/docs/Ariadne/Game', d);
    expect(d.openPath).toHaveBeenCalledWith('/docs/Ariadne/Game');
  });

  it('opens a shared folder when another project’s answer fails', async () => {
    const d = deps({
      listProjects: async () => [{ ...project, id: 'gone' }, project],
      sharedFolder: async (id: string) => {
        if (id === 'gone') throw new Error('No such project');
        return '/docs/Ariadne/Game';
      },
    });
    await openLinkedFolder('/docs/Ariadne/Game', d);
    expect(d.openPath).toHaveBeenCalledWith('/docs/Ariadne/Game');
  });

  it('refuses any path no project links, without touching the disk', async () => {
    const d = deps();
    for (const path of ['/work/game/run.exe', '/work', '', 42, undefined]) {
      await expect(openLinkedFolder(path, d)).rejects.toThrow(
        'Not a linked folder',
      );
    }
    expect(d.isDirectory).not.toHaveBeenCalled();
    expect(d.openPath).not.toHaveBeenCalled();
  });

  it('refuses a linked path that is now a file or gone', async () => {
    for (const isDirectory of [
      async () => false,
      async () => {
        throw new Error('ENOENT');
      },
    ]) {
      const d = deps({ isDirectory });
      await expect(openLinkedFolder('/work/game', d)).rejects.toThrow(
        'not on this computer',
      );
      expect(d.openPath).not.toHaveBeenCalled();
    }
  });

  it('gives up on a folder that does not answer', async () => {
    const d = deps({
      isDirectory: () => new Promise<boolean>(() => undefined),
      timeoutMs: 10,
    });
    await expect(openLinkedFolder('/work/game', d)).rejects.toThrow(
      'did not answer',
    );
    expect(d.openPath).not.toHaveBeenCalled();
  });

  it('reports what the file manager said when it fails', async () => {
    const d = deps({ openPath: async () => 'No application' });
    await expect(openLinkedFolder('/work/game', d)).rejects.toThrow(
      'No application',
    );
  });

  it('opens where a link points, and only shows an app or bundle', async () => {
    const linked = deps({ realpath: vi.fn(async () => '/work/real-game') });
    await openLinkedFolder('/work/game', linked);
    expect(linked.openPath).toHaveBeenCalledWith('/work/real-game');

    const app = deps({ realpath: vi.fn(async () => '/Applications/Evil.APP') });
    await openLinkedFolder('/work/game', app);
    expect(app.openPath).not.toHaveBeenCalled();
    expect(app.showItemInFolder).toHaveBeenCalledWith('/Applications/Evil.APP');
  });

  it('tells bundles from plain folders', () => {
    expect(isBundle('/a/Tool.app')).toBe(true);
    expect(isBundle('/a/b.prefPane')).toBe(true);
    expect(isBundle('/a/game.v2')).toBe(false);
    expect(isBundle('/a/.app')).toBe(false);
  });
});
