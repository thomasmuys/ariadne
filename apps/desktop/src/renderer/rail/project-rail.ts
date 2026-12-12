import type { Project } from '@ariadne/contracts';
import { button, el } from '../dom.ts';
import { setIcon } from '../icons.ts';
import { createMenu, placeMenu, type Menu } from '../menu-button.ts';
import { countWords } from '../needs-you/count.ts';
import { attachRailDrag } from './rail-drag.ts';
import {
  stepIndex,
  tileChoices,
  type TileAction,
  type TileChoice,
} from './rail-moves.ts';
import { paintTile, railSections } from './tile-look.ts';

export interface ProjectRailOptions {
  /** The rail's lists of pinned and other projects. */
  pinnedList: HTMLUListElement;
  pinnedDivider: HTMLElement;
  list: HTMLUListElement;
  /** Shows every project's pages, with no project chosen. */
  allProjects: HTMLButtonElement;
  /** The menu a right-click on a tile opens. */
  menu: HTMLElement;
  projects(): readonly Project[];
  /** The chosen project's id; undefined for all of them. */
  selected(): string | undefined;
  /** Chooses project `id`, or all of them for undefined. */
  select(id: string | undefined): void;
  pin(project: Project, pinned: boolean): void;
  /** Moves `project` to `index` among all projects. */
  move(project: Project, index: number): void;
  /** Opens the project's settings. */
  edit(project: Project): void;
  /** Takes the project out of the rail, to Archived projects. */
  archive(project: Project): void;
}

export interface ProjectRail {
  /** Draws the tiles again if what they show changed. */
  render(): void;
  setConnected(connected: boolean): void;
  /** How many things wait on the user in each project, for the tiles' dots. */
  setWaiting(byProject: Readonly<Record<string, number>>): void;
}

const MOVE_KEYS = ['ArrowUp', 'ArrowDown', 'Home', 'End'];

/**
 * Marks a tile with a dot while something in its project waits on the user,
 * and says how many in its tooltip and name. Changed in place, so a count
 * that moves never redraws the rail under the pointer.
 */
function markWaiting(
  tile: HTMLButtonElement,
  project: Project,
  waiting: number,
): void {
  const name =
    waiting > 0 ? `${project.name}, ${countWords(waiting)}` : project.name;
  tile.title = name;
  tile.setAttribute('aria-label', name);
  const dot = tile.querySelector('.rail-tile-dot');
  if (waiting === 0) dot?.remove();
  else if (!dot) {
    const mark = el('span', { className: 'rail-tile-dot' });
    mark.setAttribute('aria-hidden', 'true');
    tile.append(mark);
  }
}

/** Marks every tile on screen with what waits in its project. */
function markTiles(
  tiles: readonly HTMLButtonElement[],
  projects: readonly Project[],
  waiting: Readonly<Record<string, number>>,
): void {
  for (const tile of tiles) {
    const project = projects.find((each) => each.id === tile.dataset.id);
    if (project) markWaiting(tile, project, waiting[project.id] ?? 0);
  }
}

/** A project's tile in the rail, in its list item; a click chooses it. */
function projectTile(
  project: Project,
  state: {
    selected: boolean;
    connected: boolean;
    waiting: number;
    select(): void;
  },
): HTMLLIElement {
  const element = button('', state.select, {
    disabled: !state.connected,
    draggable: state.connected,
  });
  paintTile(element, project);
  element.dataset.id = project.id;
  markWaiting(element, project, state.waiting);
  element.setAttribute('aria-haspopup', 'menu');
  element.setAttribute('aria-expanded', 'false');
  if (state.selected) element.setAttribute('aria-current', 'true');
  return el('li', {}, element);
}

/** Where a key moves the focus among `count` tiles from `at`, if it does. */
function keyTarget(key: string, at: number, count: number): number | undefined {
  const to: Readonly<Record<string, number>> = {
    ArrowUp: at - 1,
    ArrowDown: at + 1,
    Home: 0,
    End: count - 1,
  };
  return to[key];
}

/**
 * The project half of the rail (docs/design.md, Project rail): All
 * projects, then a tile per project, pinned ones first in their own list.
 * Each tile shows the project's icon or first letter on its colour, and its
 * name as a tooltip and as what screen readers say. The tiles are one tab
 * stop: Up, Down, Home and End move, Alt with Up or Down moves the project,
 * and the context menu key or Shift+F10 opens the right-click menu. Tiles
 * can be dragged to reorder them within their list.
 */
export function createProjectRail(options: ProjectRailOptions): ProjectRail {
  const { pinnedList, pinnedDivider, list, allProjects } = options;
  let connected = false;
  let waiting: Readonly<Record<string, number>> = {};
  /** What the tiles on screen show; a redraw that changes nothing is skipped. */
  let drawn = '';
  let renderLater = false;

  setIcon(allProjects, 'grid', 'All projects');
  allProjects.addEventListener('click', () => options.select(undefined));

  const tiles = (): HTMLButtonElement[] => [
    ...pinnedList.querySelectorAll<HTMLButtonElement>('.rail-tile'),
    ...list.querySelectorAll<HTMLButtonElement>('.rail-tile'),
  ];
  const tileFor = (id: string | undefined) =>
    tiles().find((tile) => tile.dataset.id === id);
  const projectFor = (id: string | undefined) =>
    options.projects().find((project) => project.id === id);
  const renderHeld = () => {
    if (renderLater) render();
  };

  const menu = createTileMenu(options, {
    tileFor,
    projectFor,
    act,
    renderHeld,
  });
  const drag = attachRailDrag({
    lists: [pinnedList, list],
    projects: options.projects,
    move: options.move,
    ended: renderHeld,
  });

  function act(project: Project, action: TileAction): void {
    switch (action) {
      case 'pin':
      case 'unpin':
        return options.pin(project, action === 'pin');
      case 'up':
      case 'down': {
        const step = action === 'up' ? -1 : 1;
        const index = stepIndex(options.projects(), project, step);
        if (index !== undefined) options.move(project, index);
        return;
      }
      case 'edit':
        return options.edit(project);
      case 'archive':
        return options.archive(project);
    }
  }

  function render(): void {
    // Not under an open menu or a drag: both point at tiles on screen.
    if (menu.isOpen || drag.active) {
      renderLater = true;
      return;
    }
    renderLater = false;
    const projects = options.projects();
    const selected = options.selected();
    if (selected) allProjects.removeAttribute('aria-current');
    else allProjects.setAttribute('aria-current', 'true');
    const state = JSON.stringify([
      connected,
      selected,
      projects.map((p) => [
        p.id,
        p.name,
        p.icon,
        p.color,
        p.pinned,
        p.position,
      ]),
    ]);
    if (state === drawn) return;
    drawn = state;
    const focused = tiles().find((t) => t === document.activeElement);
    const { pinned, others } = railSections(projects);
    const tile = (project: Project) =>
      projectTile(project, {
        selected: project.id === selected,
        connected,
        waiting: waiting[project.id] ?? 0,
        select: () => options.select(project.id),
      });
    pinnedList.replaceChildren(...pinned.map(tile));
    list.replaceChildren(...others.map(tile));
    pinnedList.hidden = pinned.length === 0;
    pinnedDivider.hidden = pinned.length === 0 || others.length === 0;
    // One tab stop: the chosen project, or the first.
    const all = tiles();
    const stop = tileFor(selected) ?? all[0];
    for (const each of all) each.tabIndex = each === stop ? 0 : -1;
    if (focused) focusTile(tileFor(focused.dataset.id) ?? stop);
  }

  function focusTile(target: HTMLButtonElement | undefined): void {
    if (!target) return;
    for (const each of tiles()) each.tabIndex = each === target ? 0 : -1;
    target.focus();
    target.scrollIntoView({ block: 'nearest' });
  }

  listenToTiles([pinnedList, list], {
    tiles,
    project: projectFor,
    focus: focusTile,
    act,
    openMenu: menu.openOn,
  });

  return {
    render,
    setConnected(value) {
      connected = value;
      allProjects.disabled = !value;
      if (!value) menu.close(false);
      render();
    },
    setWaiting(byProject) {
      waiting = byProject;
      markTiles(tiles(), options.projects(), waiting);
    },
  };
}

interface TileListeners {
  tiles(): HTMLButtonElement[];
  project(id: string | undefined): Project | undefined;
  focus(tile: HTMLButtonElement | undefined): void;
  act(project: Project, action: TileAction): void;
  openMenu(tile: HTMLButtonElement, at?: MouseEvent): void;
}

/**
 * The tiles' keys and right-click: Up, Down, Home and End move the focus,
 * Alt with Up or Down moves the project, and the context menu key, Shift+F10
 * or a right-click open its menu.
 */
function listenToTiles(
  lists: readonly HTMLElement[],
  { tiles, project: projectFor, focus, act, openMenu }: TileListeners,
): void {
  function onKey(event: KeyboardEvent): void {
    const current = (event.target as Element).closest<HTMLButtonElement>(
      '.rail-tile',
    );
    const project = projectFor(current?.dataset.id);
    if (!current || !project) return;
    if (
      event.key === 'ContextMenu' ||
      (event.key === 'F10' && event.shiftKey)
    ) {
      event.preventDefault();
      openMenu(current);
    } else if (event.altKey && /^Arrow(Up|Down)$/.test(event.key)) {
      event.preventDefault();
      act(project, event.key === 'ArrowUp' ? 'up' : 'down');
    } else if (MOVE_KEYS.includes(event.key)) {
      event.preventDefault();
      const all = tiles();
      const to = keyTarget(event.key, all.indexOf(current), all.length);
      focus(to === undefined ? undefined : all[to]);
    }
  }

  for (const list of lists) {
    list.addEventListener('keydown', onKey);
    list.addEventListener('contextmenu', (event) => {
      const target = (event.target as Element).closest<HTMLButtonElement>(
        '.rail-tile',
      );
      if (!target || target.disabled) return;
      event.preventDefault();
      // The keyboard's menu key fires this too, with no pointer (detail 0).
      openMenu(target, event.detail === 0 ? undefined : event);
    });
  }
}

interface TileMenuParts {
  tileFor(id: string | undefined): HTMLButtonElement | undefined;
  projectFor(id: string | undefined): Project | undefined;
  act(project: Project, action: TileAction): void;
  /** Runs redraws held back while the menu was open. */
  renderHeld(): void;
}

/** The right-click menu of a project's tile, beside it or at the pointer. */
function createTileMenu(
  { menu: element, projects }: ProjectRailOptions,
  { tileFor, projectFor, act, renderHeld }: TileMenuParts,
): Menu & { openOn(tile: HTMLButtonElement, at?: MouseEvent): void } {
  /** The project whose tile the menu was opened on. */
  let menuFor: string | undefined;
  const menu = createMenu<TileChoice>({
    menu: element,
    choices: () => {
      const project = projectFor(menuFor);
      return project ? tileChoices(projects(), project) : [];
    },
    choose: ({ action }) => {
      const project = projectFor(menuFor);
      if (project) act(project, action);
    },
    // Looked up by id, since a redraw may have replaced the tile.
    opener: () => tileFor(menuFor),
    closed: renderHeld,
  });

  function openOn(tile: HTMLButtonElement, at?: MouseEvent): void {
    menu.close(false);
    menuFor = tile.dataset.id;
    menu.open();
    placeMenu(element, tile, at);
  }

  return {
    get isOpen() {
      return menu.isOpen;
    },
    open: menu.open,
    close: menu.close,
    openOn,
  };
}
