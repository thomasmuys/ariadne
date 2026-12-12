import { el } from '../dom.ts';
import { $, type Shell } from '../shell.ts';
import {
  followInstructions,
  type InstructionsFollower,
} from './follow-instructions.ts';
import {
  followRepositories,
  type RepositoryFollower,
} from './follow-repositories.ts';
import { sizeNote } from './instructions-text.ts';

export interface InstructionsUi {
  readonly follower: InstructionsFollower;
  /** Each project's repositories' own instruction files. */
  readonly repositories: RepositoryFollower;
  /** Shows the size note when the open page is a project's instructions. */
  render(): void;
  /** Opens a project's Instructions page, making it first if it has none. */
  open(projectId: string): Promise<void>;
}

/**
 * A project's instructions in the window: the size note in the
 * Instructions page's header, and **Edit instructions** and **Save
 * instructions as AGENTS.md…** in Ctrl+K.
 */
export function createInstructionsUi(
  shell: Shell,
  {
    openPage,
    openRepositorySettings,
  }: {
    openPage: (id: string) => void;
    /** Opens Settings › Projects on the project's repository instructions. */
    openRepositorySettings: (projectId: string) => void;
  },
): InstructionsUi {
  const { api } = shell;
  const follower = followInstructions(api, shell.showError);
  const repositories = followRepositories(api, shell.showError);
  const note = el('span', { className: 'instructions-size' });
  note.id = 'page-instructions-size';
  note.hidden = true;
  $('#page-project-note').after(note);

  /** Projects whose instructions this note asked for. */
  const asked = new Set<string>();

  const openPageRow = () =>
    shell.current && shell.pagesById.get(shell.current.id);

  function render(): void {
    const page = openPageRow();
    const projectId = page?.projectId ?? null;
    const state = projectId === null ? undefined : follower.get(projectId);
    if (projectId !== null && !state && !asked.has(projectId)) {
      // Asked once per project: one that can't answer isn't asked again
      // on every render; a reconnect asks again through the follower.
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
    note.textContent = sizeNote(state);
    note.dataset.level = state.followed ? state.level : 'empty';
  }
  follower.onChange(() => render());

  async function open(projectId: string): Promise<void> {
    const page = await follower.open(projectId);
    openPage(page.id);
  }

  shell.commands.add({
    id: 'projects.instructions',
    title: 'Edit instructions',
    keywords: [
      'project instructions',
      'rules',
      'agents',
      'AGENTS.md',
      'CLAUDE.md',
      'how to work',
    ],
    enabled: () => shell.connected && chosenProject() !== undefined,
    run: () => {
      const projectId = chosenProject();
      if (projectId !== undefined) shell.run(open(projectId));
    },
  });

  shell.commands.add({
    id: 'projects.saveAgentsFile',
    title: 'Save instructions as AGENTS.md…',
    keywords: [
      'repository instructions',
      'AGENTS.md',
      'CLAUDE.md',
      'follow repository',
      'use the repository’s file only',
    ],
    enabled: () => shell.connected && chosenProject() !== undefined,
    run: () => {
      const projectId = chosenProject();
      if (projectId !== undefined) openRepositorySettings(projectId);
    },
  });

  /**
   * The chosen project, or else the open page's, while in use: an archived
   * project is kept as it was.
   */
  function chosenProject(): string | undefined {
    const id = shell.selectedProject ?? openPageRow()?.projectId ?? undefined;
    return shell.projects.some((p) => p.id === id) ? id : undefined;
  }

  return { follower, repositories, render, open };
}
