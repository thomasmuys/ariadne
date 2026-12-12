import {
  AGENTS_FILE,
  isArchived,
  type Project,
  type RepositoryInstructions,
} from '@ariadne/contracts';
import { button, el } from '../dom.ts';
import { errorText } from '../error-text.ts';
import type {
  ProjectSettingsContext,
  ProjectSettingsGroup,
} from '../project-settings/group.ts';
import { askSaveAgentsFile } from './save-agents-dialog.ts';

/**
 * Settings › Projects › Repository instructions: whether chats follow each
 * linked repository's own instruction files (AGENTS.md, CLAUDE.md), **Save
 * as AGENTS.md…** to write the project's instructions into one, and **Use
 * the repository's file only**.
 */
export const repositoryInstructionsGroup: ProjectSettingsGroup = {
  id: 'repository-instructions',
  title: 'Repository instructions',
  settings: [
    {
      label: 'Follow a repository’s instructions',
      help: 'Whether chats in the project follow a linked repository’s AGENTS.md and CLAUDE.md.',
      keywords: ['AGENTS.md', 'CLAUDE.md', 'repository', 'rules', 'follow'],
      anchor: 'project-settings-repository-instructions',
    },
    {
      label: 'Save as AGENTS.md',
      help: 'Write the project’s instructions into a repository’s AGENTS.md, to share them with others.',
      keywords: ['export', 'instructions', 'AGENTS.md', 'share'],
      anchor: 'project-settings-repository-instructions',
    },
    {
      label: 'Use the repository’s file only',
      help: 'Stop sending the Instructions page once the repository’s AGENTS.md holds it.',
      keywords: ['instructions', 'AGENTS.md', 'file only'],
      // Drawn once the repositories are read: the group stands for it.
      anchor: 'project-settings-repository-instructions',
    },
  ],
  mount(context) {
    /** Projects asked about while the section shows. */
    const asked = new Set<string>();
    const failed = new Map<string, string>();
    let stops: (() => void)[] = [];

    function load(projectId: string): void {
      context.repositories.load(projectId).then(
        () => failed.delete(projectId),
        (error: unknown) => {
          failed.set(projectId, errorText(error));
          context.redraw();
        },
      );
      context.instructions.load(projectId).catch(() => {
        // The switch keeps its last state; the instructions tile says why.
      });
    }

    function draw(project: Project): Node[] {
      if (!asked.has(project.id)) {
        asked.add(project.id);
        load(project.id);
      }
      const intro = el('p', {
        className: 'settings-intro',
        textContent:
          'Chats in this project follow a linked repository’s own instruction files (CLAUDE.md, AGENTS.md and the files they import) once you say so; the project’s Instructions page wins where they disagree. Agents in runs read the files themselves, as in a terminal, and Gemini CLI reads AGENTS.md too.',
      });
      const state = context.repositories.get(project.id);
      const why = failed.get(project.id);
      if (!state)
        return [
          intro,
          why === undefined
            ? el('p', {
                className: 'hint',
                textContent: 'Looking at the repositories…',
              })
            : retryRow(why, () => load(project.id)),
        ];
      if (state.repositories.length === 0)
        return [
          intro,
          el('p', {
            className: 'hint',
            textContent:
              'No linked folders on this computer. Link a folder above to follow its instruction files.',
          }),
        ];
      const list = el('ul', { className: 'repository-instructions' });
      list.setAttribute('aria-label', `Repositories of ${project.name}`);
      list.append(
        ...state.repositories.map((repository) =>
          repositoryRow(context, project, repository),
        ),
      );
      const anyFollowed = state.repositories.some(
        (repository) =>
          repository.follow === 'yes' && repository.files.length > 0,
      );
      return [intro, list, fileOnlyRow(context, project, anyFollowed)];
    }

    return {
      draw,
      show() {
        asked.clear();
        stops = [
          context.repositories.onChange(() => context.redraw()),
          context.instructions.onChange(() => context.redraw()),
        ];
      },
      hide() {
        for (const stop of stops) stop();
        stops = [];
      },
    };
  },
};

/** Why the repositories couldn't be read, with Try again. */
function retryRow(why: string, retry: () => void): HTMLElement {
  const again = button('Try again', retry, { className: 'small' });
  again.dataset.focusKey = 'repositories:retry';
  return el(
    'p',
    { className: 'hint' },
    `Couldn’t read the repositories: ${why} `,
    again,
  );
}

/** One repository: its files, Follow in chats, and Save as AGENTS.md…. */
function repositoryRow(
  context: ProjectSettingsContext,
  project: Project,
  repository: RepositoryInstructions,
): HTMLElement {
  const key = repository.root;
  const box = el('input', {
    type: 'checkbox',
    checked: repository.follow === 'yes',
    disabled: isArchived(project),
  });
  box.id = `project-settings-follow-${encodeURIComponent(key)}`;
  box.dataset.focusKey = `follow:${key}`;
  box.addEventListener('change', () => {
    const follow = box.checked;
    context.repositories
      .follow(project.id, repository.root, follow)
      .then(() =>
        context.showNotice(
          follow
            ? `Chats follow ${repository.name}’s instructions.`
            : `Chats no longer follow ${repository.name}’s instructions.`,
        ),
      )
      .catch((error: unknown) => {
        box.checked = !follow;
        context.onError(error);
      });
  });
  const files =
    repository.files.length === 0
      ? 'No instruction files yet.'
      : `${repository.files.join(', ')}${repository.follow === 'ask' ? ' · Not answered yet: not followed' : ''}`;
  const save = button(`Save as ${AGENTS_FILE}…`, () =>
    saveAgentsFile(context, project, repository, save),
  );
  save.className = 'small';
  save.disabled = isArchived(project);
  save.dataset.focusKey = `save:${key}`;
  save.setAttribute(
    'aria-label',
    `Save the project’s instructions as ${AGENTS_FILE} in ${repository.name}`,
  );
  return el(
    'li',
    {},
    el(
      'div',
      { className: 'repository-instructions-head' },
      el('span', {
        className: 'repository-instructions-name',
        textContent: repository.name,
      }),
      el('span', { className: 'folder-path', textContent: repository.root }),
    ),
    el('p', { className: 'hint', textContent: files }),
    el(
      'div',
      { className: 'repository-instructions-actions' },
      el(
        'label',
        { className: 'setting-check', htmlFor: box.id },
        box,
        'Follow in chats',
      ),
      save,
    ),
  );
}

/** Use the repository's file only, with Undo. */
function fileOnlyRow(
  context: ProjectSettingsContext,
  project: Project,
  /** Whether chats follow a repository's files, to use in the page's place. */
  anyFollowed: boolean,
): HTMLElement {
  const state = context.instructions.get(project.id);
  const on = state?.fileOnly ?? false;
  const box = el('input', {
    type: 'checkbox',
    checked: on,
    // Ticked with nothing followed, chats would get no instructions at all;
    // once ticked it can always be unticked.
    disabled:
      state === undefined || isArchived(project) || (!on && !anyFollowed),
  });
  box.id = 'project-settings-file-only';
  box.dataset.focusKey = 'file-only';
  box.addEventListener('change', () => {
    const fileOnly = box.checked;
    setFileOnly(context, project, fileOnly).catch((error: unknown) => {
      box.checked = !fileOnly;
      context.onError(error);
    });
  });
  return el(
    'div',
    {},
    el(
      'label',
      { className: 'setting-check', htmlFor: box.id },
      box,
      'Use the repository’s file only',
    ),
    el('p', {
      className: 'hint',
      textContent:
        on && !anyFollowed
          ? 'Chats and runs get no instructions now: follow a repository with instruction files in chats, or untick this to send the Instructions page again.'
          : anyFollowed
            ? 'Chats and runs stop getting the Instructions page, for when a repository’s AGENTS.md holds the instructions.'
            : 'Follow a repository with instruction files in chats first; Save as AGENTS.md… does both.',
    }),
  );
}

/** Saves whether only the repository's file is used, offering Undo. */
async function setFileOnly(
  context: ProjectSettingsContext,
  project: Project,
  fileOnly: boolean,
): Promise<void> {
  await context.api.call('projects.useRepositoryFileOnly', {
    projectId: project.id,
    fileOnly,
  });
  context.showNotice(
    fileOnly
      ? 'Chats and runs no longer get the Instructions page.'
      : 'Chats and runs get the Instructions page again.',
    {
      label: 'Undo',
      name: fileOnly
        ? 'Send the Instructions page again'
        : 'Use the repository’s file only again',
      run: () =>
        void context.api
          .call('projects.useRepositoryFileOnly', {
            projectId: project.id,
            fileOnly: !fileOnly,
          })
          .catch(context.onError),
    },
  );
}

/**
 * Save as AGENTS.md…: asks first, saying what happens to the file, then
 * writes it and offers Undo, which also takes back the switches it set.
 */
function saveAgentsFile(
  context: ProjectSettingsContext,
  project: Project,
  repository: RepositoryInstructions,
  opener: HTMLButtonElement,
): void {
  const params = { projectId: project.id, root: repository.root };
  const wasFileOnly = context.instructions.get(project.id)?.fileOnly ?? false;
  const wasFollowed = repository.follow;
  const label = opener.textContent;
  /** The button says it is busy while Ariadne looks at the file. */
  const busy = (on: boolean) => {
    opener.disabled = on;
    opener.textContent = on ? 'Saving…' : label;
  };
  busy(true);
  void (async () => {
    const save = await context.api
      .call('projects.instructionsFile', params)
      .finally(() => busy(false));
    // The box is modal from here, and gives the keyboard back to the button.
    const choice = await askSaveAgentsFile(save, opener);
    if (!choice) return;
    await context.api.call('projects.saveInstructionsFile', params);
    // The file changed: Undo shows before anything else can fail.
    context.showNotice(`Saved the instructions to ${save.path}.`, {
      label: 'Undo',
      name: `Put ${AGENTS_FILE} back as it was`,
      run: () =>
        void undoSave(
          context,
          params,
          choice.fileOnly && {
            wasFileOnly,
            wasFollowed,
          },
        ).catch(context.onError),
    });
    if (!choice.fileOnly) return;
    if (wasFollowed !== 'yes')
      await context.repositories.follow(project.id, repository.root, true);
    if (!wasFileOnly)
      await context.api.call('projects.useRepositoryFileOnly', {
        projectId: project.id,
        fileOnly: true,
      });
  })().catch(context.onError);
}

/** Undo of Save as AGENTS.md…: the file, then the switches the save set. */
async function undoSave(
  context: ProjectSettingsContext,
  params: { projectId: string; root: string },
  switched:
    | false
    | { wasFileOnly: boolean; wasFollowed: RepositoryInstructions['follow'] },
): Promise<void> {
  await context.api.call('projects.undoInstructionsFile', params);
  if (!switched) return;
  if (!switched.wasFileOnly)
    await context.api.call('projects.useRepositoryFileOnly', {
      projectId: params.projectId,
      fileOnly: false,
    });
  if (switched.wasFollowed !== 'yes')
    await context.repositories.follow(
      params.projectId,
      params.root,
      // Not asked before: asked again, as it was.
      switched.wasFollowed === 'ask' ? null : false,
    );
}
