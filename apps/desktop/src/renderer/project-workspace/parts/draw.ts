import type {
  Project,
  ProjectInstructions,
  ProjectMemory,
  ProjectRepositoryInstructions,
  ProjectWorkspace,
  SharedFolderState,
} from '@ariadne/contracts';
import { isArchived } from '@ariadne/contracts';
import { button, el } from '../../dom.ts';
import { icon, type IconName } from '../../icons.ts';
import { plural } from '../../plural.ts';
import { instructionsTile } from '../../project-instructions/instructions-text.ts';
import { memoryTile } from '../../project-memory/memory-text.ts';
import {
  sharedTile,
  type SharedTile,
} from '../../project-shared-files/shared-text.ts';
import { askRepositories, type AskActions } from './ask-repository.ts';
import {
  readyProblems,
  repositoriesTile,
  type ReadyProblem,
} from '../workspace-state.ts';

/** What the strip's buttons do. */
export interface StripActions extends AskActions {
  /** Opens the project's settings at its linked folders. */
  editFolders(): void;
  /** Restores an archived project, with Undo. */
  restore(project: Project): void;
  /** Looks at the folders again after a look failed. */
  retry(): void;
  /** Opens the project's Instructions page, making it first if need be. */
  openInstructions(project: Project): void;
  /** Opens the project's Memory page, making it first if need be. */
  openMemory(project: Project): void;
  /** Opens the Memory page and asks AI for a shorter one (**Tidy memory**). */
  tidyMemory(project: Project): void;
  /**
   * Opens the shared folder in the system file manager, making it first
   * when there is none.
   */
  openShared(project: Project): void;
  /** **Make it again**: makes a shared folder that went, where it was. */
  remakeShared(project: Project): void;
  /** Opens the project's settings at Shared files. */
  editShared(): void;
  /** **Choose a shared folder…**: picks a folder to share. */
  chooseShared(project: Project): void;
}

/** What the strip draws: the project, and what the host last found. */
export interface StripState {
  project: Project;
  found: ProjectWorkspace | undefined;
  /** Why the last look failed, if it did. */
  failed: string | undefined;
  /** Its instructions as the host last told, or undefined until it did. */
  instructions: ProjectInstructions | undefined;
  /** Why the instructions couldn't be read, if they couldn't. */
  instructionsFailed?: string | undefined;
  /** Its memory as the host last told, or undefined until it did. */
  memory?: ProjectMemory | undefined;
  /** Why the memory couldn't be read, if it couldn't. */
  memoryFailed?: string | undefined;
  /** Its repositories' own instruction files, once the host told. */
  repositories?: ProjectRepositoryInstructions | undefined;
  /** Its shared folder as the host last told, or undefined until it did. */
  shared?: SharedFolderState | undefined;
  /** Why the shared folder couldn't be read, if it couldn't. */
  sharedFailed?: string | undefined;
}

/** How many linked folders the Repositories tile lists before `N more`. */
export const TILE_LINES = 3;

function tileHead(title: string, name: IconName): HTMLElement {
  return el(
    'span',
    { className: 'workspace-tile-head' },
    icon(name),
    el('span', { className: 'workspace-tile-title', textContent: title }),
  );
}

function instructionsButton(
  { project, instructions, instructionsFailed }: StripState,
  actions: StripActions,
): HTMLElement {
  const tile = instructionsTile(instructions, instructionsFailed);
  const b = button('', () => actions.openInstructions(project), {
    className: [
      'workspace-tile',
      ...(tile.empty ? ['empty'] : []),
      ...(tile.warn ? ['warn'] : []),
    ].join(' '),
    title: tile.empty
      ? 'Make the project’s Instructions page'
      : 'Open the project’s Instructions page',
  });
  b.dataset.focusKey = 'tile:instructions';
  b.setAttribute(
    'aria-label',
    `Instructions: ${tile.status}. ${tile.empty ? 'Write instructions' : 'Edit instructions'}`,
  );
  b.append(
    tileHead('Instructions', 'instructions'),
    el('span', {
      className: 'workspace-tile-status',
      textContent: tile.status,
    }),
  );
  return el('li', {}, b);
}

function memoryButton(
  { project, memory, memoryFailed }: StripState,
  actions: StripActions,
): HTMLElement {
  const tile = memoryTile(memory, memoryFailed);
  const b = button('', () => actions.openMemory(project), {
    className: [
      'workspace-tile',
      ...(tile.empty ? ['empty'] : []),
      ...(tile.warn ? ['warn'] : []),
    ].join(' '),
    title: tile.empty
      ? 'Start the project’s Memory page'
      : 'Open the project’s Memory page',
  });
  b.dataset['focusKey'] = 'tile:memory';
  const said = tile.news ? `${tile.status}, ${tile.news}` : tile.status;
  b.setAttribute(
    'aria-label',
    `Memory: ${said}. ${tile.empty ? 'Start memory' : 'Open memory'}`,
  );
  b.append(
    tileHead('Memory', 'memory'),
    el('span', {
      className: 'workspace-tile-status',
      textContent: tile.status,
    }),
    ...(tile.news
      ? [
          el('span', {
            className: 'workspace-tile-news',
            textContent: tile.news,
          }),
        ]
      : []),
  );
  if (!tile.tidy) return el('li', {}, b);
  // A button of its own beside the tile: a button can't hold another.
  const tidy = button('Tidy memory', () => actions.tidyMemory(project), {
    className: 'quiet small workspace-tile-action',
    title: 'Ask AI for a shorter Memory page, to accept or undo',
  });
  tidy.dataset['focusKey'] = 'tile:tidy-memory';
  return el('li', { className: 'workspace-tile-with-action' }, b, tidy);
}

/** What the Shared files tile says it does when clicked, in its title and name. */
function sharedWords(tile: SharedTile): { title: string; verb: string } {
  if (tile.empty)
    return {
      title: 'Make a shared folder in Documents › Ariadne and list its files',
      verb: 'Make a shared folder',
    };
  if (tile.missing)
    return {
      title: 'Make it again or find it in the project’s settings',
      verb: 'Fix in settings',
    };
  return { title: 'List the shared files below', verb: 'Show files' };
}

/** The shared folder's name under the tile's status, marked when it went. */
function sharedLine(
  tile: SharedTile,
  shared: SharedFolderState | undefined,
): HTMLElement[] {
  if (!tile.name || !shared || shared.state === 'none') return [];
  const line = el(
    'span',
    {
      className: tile.missing ? 'workspace-line missing' : 'workspace-line',
      title: shared.path,
    },
    el('span', { className: 'workspace-line-name', textContent: tile.name }),
  );
  return [el('span', { className: 'workspace-lines' }, line)];
}

function sharedButton(
  { project, shared, sharedFailed }: StripState,
  actions: StripActions,
): HTMLElement {
  const tile = sharedTile(shared, sharedFailed);
  const archived = isArchived(project);
  const settings = tile.missing || (tile.empty && archived);
  const words = sharedWords(tile);
  const b = button(
    '',
    () => (settings ? actions.editShared() : actions.openShared(project)),
    {
      className: [
        'workspace-tile',
        ...(tile.empty ? ['empty'] : []),
        ...(tile.warn ? ['warn'] : []),
      ].join(' '),
      title: words.title,
    },
  );
  b.dataset['focusKey'] = 'tile:shared';
  b.setAttribute('aria-label', `Shared files: ${tile.status}. ${words.verb}`);
  b.append(
    tileHead('Shared files', 'sharedFiles'),
    el('span', {
      className: 'workspace-tile-status',
      textContent: tile.status,
    }),
    ...sharedLine(tile, shared),
  );
  if (!tile.missing || archived) return el('li', {}, b);
  const remake = button('Make it again', () => actions.remakeShared(project), {
    className: 'quiet small workspace-tile-action',
    title: 'Make the shared folder again where it was',
  });
  remake.dataset['focusKey'] = 'tile:remake-shared';
  return el('li', { className: 'workspace-tile-with-action' }, b, remake);
}

function fix(
  problem: ReadyProblem,
  project: Project,
  actions: StripActions,
): HTMLElement {
  const text = el('span', { className: 'workspace-ready-text' });
  let action: HTMLButtonElement;
  let second: HTMLButtonElement | undefined;
  switch (problem.kind) {
    case 'archived':
      text.textContent =
        'This project is archived, so agents can’t start runs in it.';
      action = button('Restore project', () => actions.restore(project));
      break;
    case 'noFolder':
      text.textContent =
        'Agents need a folder to work in: link one, or give the project a shared folder.';
      action = button('Link a folder…', () => actions.editFolders());
      second = button('Choose a shared folder…', () =>
        actions.chooseShared(project),
      );
      break;
    case 'sharedMissing':
      text.textContent = `The shared folder ${problem.path} wasn’t found.`;
      action = button('Make it again', () => actions.remakeShared(project));
      break;
    case 'folderMissing':
      text.textContent = `${problem.path} wasn’t found.`;
      action = button('Change folders…', () => actions.editFolders());
      break;
  }
  const key = `fix:${problem.kind}:${'path' in problem ? problem.path : ''}`;
  action.className = 'small';
  action.dataset.focusKey = key;
  if (!second)
    return el('li', { className: 'workspace-ready-item' }, text, action);
  second.className = 'small';
  second.dataset.focusKey = `${key}:shared`;
  return el(
    'li',
    { className: 'workspace-ready-item' },
    text,
    el('span', { className: 'workspace-ready-actions' }, action, second),
  );
}

/** **Ready to work** with each fix, or undefined when nothing is missing. */
function readyBlock(
  { project, found, shared, sharedFailed }: StripState,
  actions: StripActions,
): HTMLElement | undefined {
  const problems = readyProblems(
    project,
    found,
    shared,
    sharedFailed !== undefined,
  );
  if (problems.length === 0) return undefined;
  const title = el('h3', {
    textContent: `Ready to work: ${plural(problems.length, 'thing')} left`,
  });
  title.id = 'workspace-ready-title';
  const list = el('ul');
  list.setAttribute('aria-labelledby', title.id);
  list.append(...problems.map((problem) => fix(problem, project, actions)));
  return el('div', { className: 'workspace-ready' }, title, list);
}

function repositoriesButton(
  { project, found, failed }: StripState,
  actions: StripActions,
): HTMLElement {
  const tile = repositoriesTile(project, found);
  const b = button('', () => actions.editFolders(), {
    className: tile.empty ? 'workspace-tile empty' : 'workspace-tile',
    title: 'Change linked folders in the project’s settings',
  });
  b.dataset.focusKey = 'tile:repositories';
  const status = el('span', {
    className: 'workspace-tile-status',
    textContent: failed ? 'Couldn’t check the folders' : tile.status,
  });
  b.setAttribute(
    'aria-label',
    `Repositories: ${status.textContent}. Change linked folders`,
  );
  b.append(tileHead('Repositories', 'repository'), status);
  const lines = tile.lines.slice(0, TILE_LINES).map((line) =>
    el(
      'span',
      {
        className: line.missing ? 'workspace-line missing' : 'workspace-line',
        title: line.path,
      },
      el('span', { className: 'workspace-line-name', textContent: line.name }),
      ...(line.detail
        ? [
            el('span', {
              className: line.branch
                ? 'workspace-line-detail branch'
                : 'workspace-line-detail',
              textContent: line.detail,
            }),
          ]
        : []),
    ),
  );
  const more = tile.lines.length - TILE_LINES;
  if (more > 0)
    lines.push(
      el('span', { className: 'workspace-line', textContent: `${more} more` }),
    );
  if (lines.length > 0)
    b.append(el('span', { className: 'workspace-lines' }, ...lines));
  return el('li', {}, b);
}

/** Why the folders couldn't be checked, and a way to try again. */
function failedRow(why: string, actions: StripActions): HTMLElement {
  const again = button('Try again', () => actions.retry(), {
    className: 'small',
  });
  again.dataset.focusKey = 'retry';
  return el(
    'p',
    { className: 'workspace-failed' },
    el('span', { textContent: `Couldn’t check the folders: ${why}` }),
    again,
  );
}

/**
 * The strip's content: Ready to work, if anything is missing, the
 * repositories to ask about, then the tiles.
 */
export function stripContent(
  state: StripState,
  actions: StripActions,
): HTMLElement[] {
  const ready = readyBlock(state, actions);
  const tiles = el('ul', { className: 'workspace-tiles' });
  tiles.setAttribute('aria-label', 'Workspace');
  tiles.append(
    instructionsButton(state, actions),
    memoryButton(state, actions),
    sharedButton(state, actions),
    repositoriesButton(state, actions),
  );
  return [
    ...(ready ? [ready] : []),
    ...askRepositories(state.project, state.repositories, actions),
    tiles,
    ...(state.failed ? [failedRow(state.failed, actions)] : []),
  ];
}
