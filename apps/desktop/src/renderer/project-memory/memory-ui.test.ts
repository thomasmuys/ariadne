// @vitest-environment happy-dom
import {
  MAX_REWRITE_CHARS,
  type HostEvent,
  type Page,
  type ProjectMemory,
} from '@ariadne/contracts';
import { describe, expect, it, vi } from 'vitest';
import { createCommandRegistry } from '../commands/registry.ts';
import type { Shell } from '../shell.ts';
import { createMemoryUi } from './memory-ui.ts';

const GAME = '00000000-0000-4000-a000-000000000001';
const OLD = '00000000-0000-4000-a000-000000000009';
const PAGE = '00000000-0000-4000-a000-000000000002';

const page = (id: string, projectId: string | null): Page =>
  ({ id, title: 'Memory', projectId }) as Page;

const memory = (lines: number, cut = false): ProjectMemory => ({
  projectId: GAME,
  pageId: PAGE,
  chars: lines * 20,
  lines,
  cut,
  usePersonal: true,
  newNotes: 0,
});

function setup() {
  document.body.innerHTML = `
    <main><span id="page-project-note"></span></main>
    <div id="palette" hidden></div>
    <ol data-project-id="${GAME}"><li><p data-remember>Tests need xvfb-run.</p></li></ol>`;
  const listeners: ((event: HostEvent) => void)[] = [];
  const call = vi.fn((method: string) =>
    method === 'projects.openMemory'
      ? Promise.resolve(page(PAGE, GAME))
      : method === 'projects.remember'
        ? Promise.resolve({ memory: memory(2), pageId: PAGE, undo: 'AAA=' })
        : method === 'projects.memorySeen'
          ? Promise.resolve(memory(4))
          : Promise.resolve(memory(1)),
  );
  const showNotice = vi.fn();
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
    pagesById: new Map([[PAGE, page(PAGE, GAME)]]),
    current: { id: PAGE },
    projects: [{ id: GAME, name: 'Ember Run' }],
    archivedProjects: [{ id: OLD }],
    selectedProject: GAME as string | undefined,
    connected: true,
    run: (work: Promise<unknown>) => void work,
    showError: vi.fn(),
    showNotice,
  } as unknown as Shell;
  const opened: string[] = [];
  const selectAll = vi.fn();
  const text = { words: 'Tests need xvfb-run.' };
  const editor = {
    commands: { selectAll },
    state: {
      doc: { content: { size: 1 }, textBetween: () => text.words },
    },
  };
  Object.assign(shell.current!, { editor });
  const rewrite = vi.fn();
  const ui = createMemoryUi(shell, {
    openPage: (id) => {
      opened.push(id);
      return Promise.resolve();
    },
    rewrite,
  });
  const note = document.querySelector<HTMLElement>('#page-memory-note')!;
  const tell = (state: ProjectMemory) => {
    for (const listener of listeners)
      listener({ type: 'event', event: 'projects.memory', data: state });
  };
  return {
    ui,
    shell,
    note,
    tell,
    call,
    opened,
    showNotice,
    rewrite,
    selectAll,
    editor,
    text,
  };
}

/** Selects the answer's words and lets the button look at them. */
async function selectAnswer(): Promise<void> {
  const text = document.querySelector('[data-remember]')!.firstChild as Text;
  const range = document.createRange();
  range.setStart(text, 0);
  range.setEnd(text, 10);
  document.getSelection()!.removeAllRanges();
  document.getSelection()!.addRange(range);
  document.dispatchEvent(new Event('selectionchange'));
  await new Promise((resolve) => requestAnimationFrame(resolve));
}

describe('the project’s Memory page note, Remember and Ctrl+K', () => {
  it('shows the note on the project’s Memory page only', () => {
    const { note, tell } = setup();
    tell(memory(3));
    expect(note.hidden).toBe(false);
    expect(note.textContent).toContain('3 lines');
    expect(note.dataset.level).toBe('ok');
    tell(memory(300, true));
    expect(note.dataset.level).toBe('cut');
    tell({ ...memory(3), pageId: '00000000-0000-4000-a000-000000000003' });
    expect(note.hidden).toBe(true);
  });

  it('marks notes from agents seen while the Memory page is open, once at a time', async () => {
    const { tell, call } = setup();
    tell({ ...memory(3), newNotes: 2 });
    tell({ ...memory(4), newNotes: 3 });
    await vi.waitFor(() =>
      expect(call).toHaveBeenCalledWith('projects.memorySeen', {
        projectId: GAME,
      }),
    );
    expect(
      call.mock.calls.filter(([method]) => method === 'projects.memorySeen'),
    ).toHaveLength(1);
    // On another page, nothing is seen.
    call.mockClear();
    tell({ ...memory(3), pageId: OLD, newNotes: 1 });
    await Promise.resolve();
    expect(call).not.toHaveBeenCalledWith('projects.memorySeen', {
      projectId: GAME,
    });
  });

  it('waits to mark notes seen while another view hides the page', async () => {
    const { tell, call } = setup();
    const main = document.querySelector('main')!;
    main.dataset['view'] = 'runs';
    tell({ ...memory(3), newNotes: 2 });
    await Promise.resolve();
    expect(call).not.toHaveBeenCalledWith('projects.memorySeen', {
      projectId: GAME,
    });
    delete main.dataset['view'];
    await vi.waitFor(() =>
      expect(call).toHaveBeenCalledWith('projects.memorySeen', {
        projectId: GAME,
      }),
    );
  });

  it('tidies the memory from Ctrl+K: the whole page, through Ask AI', async () => {
    const { shell, tell, rewrite, selectAll, editor, opened } = setup();
    tell(memory(0));
    expect(shell.commands.run('projects.tidyMemory')).toBe(false);
    tell(memory(40, true));
    expect(shell.commands.run('projects.tidyMemory')).toBe(true);
    await vi.waitFor(() =>
      expect(rewrite).toHaveBeenCalledWith(editor, { action: 'tidyMemory' }),
    );
    expect(opened).toEqual([PAGE]);
    expect(selectAll).toHaveBeenCalled();
  });

  it('says when the page is too long to tidy at once', async () => {
    const { shell, tell, rewrite, text } = setup();
    const showError = vi.spyOn(shell, 'showError');
    text.words = 'x'.repeat(MAX_REWRITE_CHARS + 1);
    tell(memory(400, true));
    shell.commands.run('projects.tidyMemory');
    await vi.waitFor(() =>
      expect(showError).toHaveBeenCalledWith(
        expect.objectContaining({
          message: expect.stringContaining('too long to tidy at once'),
        }),
      ),
    );
    expect(rewrite).not.toHaveBeenCalled();
  });

  it('opens the chosen project’s memory from Ctrl+K, not an archived one’s', async () => {
    const { shell, opened, call } = setup();
    expect(shell.commands.run('projects.memory')).toBe(true);
    await vi.waitFor(() => expect(opened).toEqual([PAGE]));
    expect(call).toHaveBeenCalledWith('projects.openMemory', {
      projectId: GAME,
    });
    shell.selectedProject = OLD;
    shell.current = undefined;
    expect(shell.commands.run('projects.memory')).toBe(false);
  });

  it('remembers the selection from Ctrl+K only while there is one, with Undo', async () => {
    const { shell, call, showNotice } = setup();
    expect(shell.commands.run('projects.rememberSelection')).toBe(false);
    await selectAnswer();
    expect(
      document.querySelector<HTMLElement>('.remember-selection')!.hidden,
    ).toBe(false);
    expect(shell.commands.run('projects.rememberSelection')).toBe(true);
    await vi.waitFor(() => expect(showNotice).toHaveBeenCalled());
    expect(call).toHaveBeenCalledWith('projects.remember', {
      projectId: GAME,
      text: 'Tests need',
    });
    const [text, action] = showNotice.mock.calls[0]!;
    expect(text).toBe('Remembered in Ember Run’s memory.');
    action.run();
    expect(call).toHaveBeenCalledWith('pages.update', {
      id: PAGE,
      update: 'AAA=',
    });
    // Taken: the selection is gone, and so is the command.
    expect(shell.commands.run('projects.rememberSelection')).toBe(false);
  });
});
