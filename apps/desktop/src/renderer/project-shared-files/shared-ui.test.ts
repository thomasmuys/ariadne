import type { HostEvent, SharedFolderState } from '@ariadne/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { NoticeAction } from '../notice.ts';
import { addSharedFilesCommand, createSharedFilesUi } from './shared-ui.ts';

const GAME = '00000000-0000-4000-a000-000000000001';
const PATH = '/docs/Ariadne/Game';

const ready = (path = PATH): SharedFolderState => ({
  projectId: GAME,
  state: 'ready',
  path,
  files: 0,
  more: false,
  newFiles: 0,
  searchInside: true,
});

/** A host that keeps one project's shared folder. */
function setup(start: SharedFolderState, picked: string[] = []) {
  let state = start;
  const listeners: ((event: HostEvent) => void)[] = [];
  const call = vi.fn(
    async (method: string, params: { path?: string | null }) => {
      if (method === 'projects.makeSharedFolder') state = ready();
      if (method === 'projects.setSharedFolder')
        state =
          params.path === null || params.path === undefined
            ? { projectId: GAME, state: 'none' }
            : ready(params.path);
      return state;
    },
  );
  const openFolder = vi.fn(async () => {});
  const notices: { text: string; action?: NoticeAction | undefined }[] = [];
  const openSettings = vi.fn();
  const ui = createSharedFilesUi({
    api: {
      call,
      openFolder,
      pickFolders: async () => picked,
      onHostEvent: (listener: (event: HostEvent) => void) => {
        listeners.push(listener);
        return () => {};
      },
      onHostState: () => () => {},
      getHostState: () => new Promise(() => {}),
    } as never,
    showNotice: (text, action) => notices.push({ text, action }),
    onError: (error) => {
      throw error;
    },
    openSettings,
  });
  const methods = () => call.mock.calls.map(([method]) => method);
  return { ui, call, methods, openFolder, notices, openSettings };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('a project’s shared folder in the window', () => {
  it('makes one on Open when there is none, then opens it', async () => {
    const { ui, methods, openFolder, notices } = setup({
      projectId: GAME,
      state: 'none',
    });
    await ui.open(GAME);
    expect(methods()).toEqual([
      'projects.sharedFolder',
      'projects.makeSharedFolder',
    ]);
    expect(openFolder).toHaveBeenCalledWith(PATH);
    expect(notices[0]?.text).toBe(
      'Made the shared folder Game. You and agents can put files there.',
    );
  });

  it('opens Settings for a folder that went', async () => {
    const { ui, openFolder, openSettings } = setup({
      projectId: GAME,
      state: 'missing',
      path: PATH,
      searchInside: true,
    });
    await ui.open(GAME);
    expect(openFolder).not.toHaveBeenCalled();
    expect(openSettings).toHaveBeenCalledWith(GAME);
  });

  it('shares a chosen folder, and Undo puts the old one back', async () => {
    const { ui, call, notices } = setup(ready(), ['/work/designs']);
    await ui.follower.load(GAME);
    await ui.choose(GAME);
    expect(ui.follower.get(GAME)).toMatchObject({ path: '/work/designs' });
    expect(notices.at(-1)?.text).toBe(
      'Sharing designs with the project’s agents.',
    );
    notices.at(-1)?.action?.run();
    await settle();
    expect(call).toHaveBeenLastCalledWith('projects.setSharedFolder', {
      projectId: GAME,
      path: PATH,
    });
    expect(ui.follower.get(GAME)).toMatchObject({ path: PATH });
  });

  it('does nothing when the picker is cancelled', async () => {
    const { ui, methods } = setup(ready());
    await ui.choose(GAME);
    expect(methods()).toEqual([]);
  });

  it('stops sharing with Undo, and says the files stay', async () => {
    const { ui, notices } = setup(ready());
    await ui.follower.load(GAME);
    await ui.stop(GAME);
    expect(ui.follower.get(GAME)).toEqual({ projectId: GAME, state: 'none' });
    expect(notices.at(-1)?.text).toBe(
      'Stopped sharing Game. Its files stay where they are.',
    );
    notices.at(-1)?.action?.run();
    await settle();
    expect(ui.follower.get(GAME)).toMatchObject({ state: 'ready', path: PATH });
  });

  it('offers no Undo back to a folder that went', async () => {
    const { ui, notices } = setup({
      projectId: GAME,
      state: 'missing',
      path: PATH,
      searchInside: true,
    });
    await ui.follower.load(GAME);
    await ui.stop(GAME);
    expect(notices.at(-1)?.action).toBeUndefined();
  });

  it('has Open shared files in Ctrl+K for the chosen project', () => {
    const added: {
      id: string;
      enabled: () => boolean;
      run: () => void;
    }[] = [];
    const shell = {
      commands: {
        add: (command: (typeof added)[number]) => added.push(command),
      },
      connected: true,
      projects: [{ id: GAME }],
      selectedProject: undefined as string | undefined,
      current: undefined,
      pagesById: new Map(),
      run: vi.fn(),
    };
    const open = vi.fn(async () => {});
    addSharedFilesCommand(shell as never, { open });
    const [command] = added;
    expect(command?.id).toBe('projects.sharedFiles');
    expect(command?.enabled()).toBe(false);
    shell.selectedProject = GAME;
    expect(command?.enabled()).toBe(true);
    command?.run();
    expect(open).toHaveBeenCalledWith(GAME);
    shell.connected = false;
    expect(command?.enabled()).toBe(false);
  });
});
