import {
  isArchived,
  type Project,
  ProjectRepositoryInstructions,
  RepositoryInstructions,
} from '@ariadne/contracts';
import { button, el } from '../../dom.ts';
import type { RepositoryFollower } from '../../project-instructions/follow-repositories.ts';

/** What the question's buttons do. */
export interface AskActions {
  /** Saves whether chats in `project` follow the repository at `root`. */
  followRepository(project: Project, root: string, follow: boolean): void;
}

/** The repositories with instruction files that no one answered for yet. */
const toAsk = (
  state: ProjectRepositoryInstructions | undefined,
): RepositoryInstructions[] =>
  state?.repositories.filter(
    (repository) => repository.follow === 'ask' && repository.files.length > 0,
  ) ?? [];

/**
 * **Follow this repository's instructions?** for each repository whose
 * files no one answered for, with their first lines: asked once per
 * repository, on the project's home. Settings › Projects changes the
 * answer later.
 */
export function askRepositories(
  project: Project,
  state: ProjectRepositoryInstructions | undefined,
  actions: AskActions,
): HTMLElement[] {
  // An archived project changes nothing until it is restored.
  if (isArchived(project)) return [];
  return toAsk(state).map((repository, index) => {
    const title = el('h3', {
      textContent: `Follow ${repository.name}’s instructions?`,
    });
    title.id = `workspace-ask-${index}`;
    const files = repository.files.join(', ');
    const note = el('p', {
      className: 'workspace-ask-text',
      textContent: `The repository has instructions for anyone working on its code (${files}). Chats in this project follow them once you say so; agents in runs read them themselves. They start:`,
    });
    const preview = el('pre', {
      className: 'workspace-ask-preview',
      textContent: repository.preview,
      tabIndex: 0,
    });
    preview.setAttribute('aria-label', `The start of ${files}`);
    const no = button('Don’t follow', () =>
      actions.followRepository(project, repository.root, false),
    );
    no.className = 'small';
    no.dataset.focusKey = `ask:no:${repository.root}`;
    no.setAttribute(
      'aria-label',
      `Don’t follow ${repository.name}’s instructions`,
    );
    const yes = button('Follow', () =>
      actions.followRepository(project, repository.root, true),
    );
    yes.className = 'small primary';
    yes.dataset.focusKey = `ask:yes:${repository.root}`;
    yes.setAttribute('aria-label', `Follow ${repository.name}’s instructions`);
    const box = el(
      'div',
      { className: 'workspace-ask' },
      title,
      note,
      preview,
      el('div', { className: 'workspace-ask-actions' }, no, yes),
    );
    box.setAttribute('role', 'group');
    box.setAttribute('aria-labelledby', title.id);
    return box;
  });
}

/**
 * Loads of the shown project's repositories for the strip's question, a
 * draw on each change to them while the strip shows, and the answers.
 */
export function repositoryAsks(
  repositories: Pick<RepositoryFollower, 'load' | 'onChange' | 'follow'>,
  current: () => string | undefined,
  draw: () => void,
  onError: (error: unknown) => void,
): {
  load(projectId: string): void;
  /** Draws on each change to the shown project's, until `unfollow`. */
  follow(): void;
  unfollow(): void;
  /** Saves a Follow or Don't follow. */
  answer: AskActions['followRepository'];
} {
  let stop: (() => void) | undefined;
  return {
    load(projectId) {
      repositories.load(projectId).catch(() => {
        // Settings › Projects says what failed; the tiles still work.
      });
    },
    follow() {
      stop ??= repositories.onChange((state) => {
        if (state.projectId === current()) draw();
      });
    },
    unfollow() {
      stop?.();
      stop = undefined;
    },
    answer(project, root, follow) {
      repositories.follow(project.id, root, follow).catch(onError);
    },
  };
}
