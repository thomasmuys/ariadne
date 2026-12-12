// @vitest-environment happy-dom
import type { HostEvent, Page, ProjectInstructions } from '@ariadne/contracts';
import { describe, expect, it, vi } from 'vitest';
import { createCommandRegistry } from '../commands/registry.ts';
import type { Shell } from '../shell.ts';
import { createInstructionsUi } from './instructions-ui.ts';

const GAME = '00000000-0000-4000-a000-000000000001';
const OLD = '00000000-0000-4000-a000-000000000009';
const PAGE = '00000000-0000-4000-a000-000000000002';

const page = (id: string, projectId: string | null): Page =>
  ({ id, title: 'Instructions', projectId }) as Page;

const told = (
  level: ProjectInstructions['level'],
  followed = true,
): ProjectInstructions => ({
  projectId: GAME,
  pageId: PAGE,
  chars: 9_000,
  level,
  followed,
  fileOnly: false,
  digest: null,
});

function setup() {
  document.body.innerHTML = '<span id="page-project-note"></span>';
  const listeners: ((event: HostEvent) => void)[] = [];
  const call = vi.fn((method: string) =>
    method === 'projects.openInstructions'
      ? Promise.resolve(page(PAGE, GAME))
      : Promise.resolve(told('ok')),
  );
  const pages = new Map([[PAGE, page(PAGE, GAME)]]);
  const shell = {
    api: {
      call,
      onHostEvent: (listener: (event: HostEvent) => void) => {
        listeners.push(listener);
        return () => {};
      },
      onHostState: () => () => {},
      getHostState: () => new Promise(() => {}),
    },
    commands: createCommandRegistry(() => {}),
    pagesById: pages,
    current: { id: PAGE },
    projects: [{ id: GAME }],
    archivedProjects: [{ id: OLD }],
    selectedProject: GAME as string | undefined,
    connected: true,
    run: (work: Promise<unknown>) => void work,
    showError: vi.fn(),
  } as unknown as Shell;
  const opened: string[] = [];
  const ui = createInstructionsUi(shell, {
    openRepositorySettings: () => {},
    openPage: (id) => opened.push(id),
  });
  const note = document.querySelector<HTMLElement>('#page-instructions-size')!;
  const tell = (state: ProjectInstructions) => {
    for (const listener of listeners)
      listener({ type: 'event', event: 'projects.instructions', data: state });
  };
  return { ui, shell, note, tell, call, opened };
}

describe('the Instructions page’s note and Ctrl+K', () => {
  it('shows the size on the project’s Instructions page, marked by level', () => {
    const { note, tell } = setup();
    tell(told('ok', false));
    expect(note.hidden).toBe(false);
    expect(note.dataset.level).toBe('empty');
    tell(told('long'));
    expect(note.dataset.level).toBe('long');
    expect(note.textContent).toContain('9,000 characters, past the advised');
    tell(told('cut'));
    expect(note.dataset.level).toBe('cut');
    // Another page of the project: no note.
    tell({ ...told('ok'), pageId: '00000000-0000-4000-a000-000000000003' });
    expect(note.hidden).toBe(true);
  });

  it('asks once for a project it hasn’t heard of', () => {
    const { ui, call } = setup();
    ui.render();
    ui.render();
    expect(
      call.mock.calls.filter(([method]) => method === 'projects.instructions'),
    ).toHaveLength(1);
  });

  it('opens the chosen project’s page from Ctrl+K, not an archived one’s', async () => {
    const { shell, opened, call } = setup();
    expect(shell.commands.run('projects.instructions')).toBe(true);
    await vi.waitFor(() => expect(opened).toEqual([PAGE]));
    expect(call).toHaveBeenCalledWith('projects.openInstructions', {
      projectId: GAME,
    });
    shell.selectedProject = OLD;
    expect(shell.commands.run('projects.instructions')).toBe(false);
  });
});
