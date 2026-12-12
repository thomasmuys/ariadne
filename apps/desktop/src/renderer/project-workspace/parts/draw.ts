import type {
  Project,
  ProjectInstructions,
  ProjectMemory,
  ProjectRepositoryInstructions,
  ProjectWorkspace,
} from '@ariadne/contracts';
import { button, el } from '../../dom.ts';
import { icon, type IconName } from '../../icons.ts';
import { plural } from '../../plural.ts';
import { instructionsTile } from '../../project-instructions/instructions-text.ts';
import { memoryTile } from '../../project-memory/memory-text.ts';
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
}

/** How many linked folders the Repositories tile lists before `N more`. */
export const TILE_LINES = 3;

/** A tile of a later part of epic #896: what it will hold. */
interface ComingTile {
  title: string;
  icon: IconName;
  about: string;
}

/** The tiles that light up as their parts land, in the strip's order. */
const COMING: readonly ComingTile[] = [
  {
    title: 'Shared files',
    icon: 'sharedFiles',
    about: 'A folder you and agents both read and write.',
  },
];

function tileHead(title: string, name: IconName): HTMLElement {
  return el(
    'span',
    { className: 'workspace-tile-head' },
    icon(name),
    el('span', { className: 'workspace-tile-title', textContent: title }),
  );
}

function comingTile({ title, icon: name, about }: ComingTile): HTMLElement {
  const tile = el('div', { className: 'workspace-tile coming' });
  tile.append(
    tileHead(title, name),
    el('span', { className: 'workspace-tile-status', textContent: about }),
    el('span', { className: 'workspace-soon', textContent: 'Coming soon' }),
  );
  return el('li', {}, tile);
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

function fix(
  problem: ReadyProblem,
  project: Project,
  actions: StripActions,
): HTMLElement {
  const text = el('span', { className: 'workspace-ready-text' });
  let action: HTMLButtonElement;
  switch (problem.kind) {
    case 'archived':
      text.textContent =
        'This project is archived, so agents can’t start runs in it.';
      action = button('Restore project', () => actions.restore(project));
      break;
    case 'noFolder':
      text.textContent = 'Agents need a folder to work in.';
      action = button('Link a folder…', () => actions.editFolders());
      break;
    case 'folderMissing':
      text.textContent = `${problem.path} wasn’t found.`;
      action = button('Change folders…', () => actions.editFolders());
      break;
  }
  action.className = 'small';
  action.dataset.focusKey = `fix:${problem.kind}:${'path' in problem ? problem.path : ''}`;
  return el('li', { className: 'workspace-ready-item' }, text, action);
}

/** **Ready to work** with each fix, or undefined when nothing is missing. */
function readyBlock(
  { project, found }: StripState,
  actions: StripActions,
): HTMLElement | undefined {
  const problems = readyProblems(project, found);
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
    ...COMING.map(comingTile),
    repositoriesButton(state, actions),
  );
  return [
    ...(ready ? [ready] : []),
    ...askRepositories(state.project, state.repositories, actions),
    tiles,
    ...(state.failed ? [failedRow(state.failed, actions)] : []),
  ];
}
