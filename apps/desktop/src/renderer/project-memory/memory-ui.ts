import { el } from '../dom.ts';
import { $, type Shell } from '../shell.ts';
import { followMemory, type MemoryFollower } from './follow-memory.ts';
import { memoryNote } from './memory-text.ts';
import {
  createRememberButton,
  type Rememberable,
} from './remember-selection.ts';

export interface MemoryUi {
  readonly follower: MemoryFollower;
  /** Shows the note in the page's header when it is a project's Memory page. */
  render(): void;
  /** Opens a project's Memory page, making it first if it has none. */
  open(projectId: string): Promise<void>;
}

/**
 * A project's memory in the window: the note in the Memory page's header,
 * **Remember in project** under text selected in a chat's answer or a
 * run's reply, and **Open project memory** and **Remember selection in
 * project** in Ctrl+K.
 */
export function createMemoryUi(
  shell: Shell,
  { openPage }: { openPage: (id: string) => void },
): MemoryUi {
  const { api } = shell;
  const follower = followMemory(api, shell.showError);
  const note = el('span', { className: 'instructions-size memory-note' });
  note.id = 'page-memory-note';
  note.hidden = true;
  $('#page-project-note').after(note);
  /** Projects whose memory this note asked for. */
  const asked = new Set<string>();
  const inUse = (projectId: string) =>
    shell.connected && shell.projects.some((p) => p.id === projectId);

  const openPageRow = () =>
    shell.current && shell.pagesById.get(shell.current.id);

  function render(): void {
    const page = openPageRow();
    const projectId = page?.projectId ?? null;
    const state = projectId === null ? undefined : follower.get(projectId);
    if (projectId !== null && !state && !asked.has(projectId)) {
      // Asked once per project; a reconnect asks again through the follower.
      asked.add(projectId);
      follower.load(projectId).catch(() => {
        // Deleted meanwhile: no note.
      });
    }
    if (!page || state?.pageId !== page.id) {
      note.hidden = true;
      return;
    }
    note.hidden = false;
    note.textContent = memoryNote(state);
    note.dataset['level'] = state.cut ? 'cut' : 'ok';
  }
  follower.onChange(() => render());

  async function open(projectId: string): Promise<void> {
    const page = await follower.open(projectId);
    openPage(page.id);
  }

  async function remember({ projectId, text }: Rememberable): Promise<void> {
    const { pageId, undo } = await follower.remember(projectId, text);
    const name = shell.projects.find((p) => p.id === projectId)?.name;
    shell.showNotice(
      `Remembered in ${name ? `${name}’s` : 'the project’s'} memory.`,
      {
        label: 'Undo',
        name: 'Undo remembering',
        run: () =>
          shell.run(api.call('pages.update', { id: pageId, update: undo })),
      },
    );
  }

  const selection = createRememberButton({
    live: inUse,
    remember: (chosen) => shell.run(remember(chosen)),
    keepWhile: () => !$('#palette').hidden,
  });

  shell.commands.add({
    id: 'projects.memory',
    title: 'Open project memory',
    keywords: ['memory', 'remember', 'notes', 'learned', 'facts', 'agents'],
    enabled: () => chosenProject() !== undefined,
    run: () => {
      const projectId = chosenProject();
      if (projectId !== undefined) shell.run(open(projectId));
    },
  });

  shell.commands.add({
    id: 'projects.rememberSelection',
    title: 'Remember selection in project',
    keywords: ['memory', 'save', 'note', 'remember in project'],
    enabled: () => selection.pending() !== undefined,
    run: () => {
      const chosen = selection.take();
      if (chosen) shell.run(remember(chosen));
    },
  });

  /** The chosen project, or else the open page's, while in use. */
  function chosenProject(): string | undefined {
    const id = shell.selectedProject ?? openPageRow()?.projectId ?? undefined;
    return id !== undefined && inUse(id) ? id : undefined;
  }

  return { follower, render, open };
}
