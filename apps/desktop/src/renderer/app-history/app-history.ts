import type { HistoryStep } from '../../app-history/channels.ts';
import { anyProject } from '../archived-projects.ts';
import { browserShortcut } from '../../browser-tabs/shortcuts.ts';
import { dialogOpen } from '../modal.ts';
import { isMac, type Shell } from '../shell.ts';
import { PlaceHistory, samePlace, type Place } from './places.ts';

/** Views over the open page that Back leaves for the page (its versions). */
const OVER_THE_PAGE = new Set(['history']);

export interface AppHistoryOptions {
  shell: Shell;
  /** The main area: its `data-view` names the view in the page's place. */
  main: HTMLElement;
  projects: {
    showProjects(): void;
    /** Chooses project `id` and shows its home. */
    openHome(id: string): void;
    /** Shows the chosen project's home. */
    showHome(): void;
    onSwitch(listener: () => void): void;
  };
}

export interface AppHistory {
  /** The open page may have changed: notes it once the change settles. */
  track(): void;
  /** Whether Back or Forward would show a place now. */
  canStep(step: HistoryStep): boolean;
  go(step: HistoryStep): void;
  /** Calls `listener` whenever where the user is among the places changed. */
  onChange(listener: () => void): void;
  /** The task view shows task `id` now, or the list when undefined. */
  taskShown(id: string | undefined): void;
}

/**
 * Back and Forward through the places the main window showed: pages, the
 * tasks, Home, Chat, the Browser and the other views. It follows the main
 * area's `data-view` and the open page, so a view needs no code of its own
 * to be in the history. The mouse's back and forward buttons reach it from
 * main (`app-history/history-buttons.ts`) on Windows and Linux and as mouse
 * events on macOS; Alt+Left and Alt+Right (Cmd+[ and Cmd+] on macOS) as
 * keys, or from main while the Browser shows and its tab has no page left
 * that way. Go back and Go forward are in the palette too.
 */
export function createAppHistory(options: AppHistoryOptions): AppHistory {
  const { shell, main, projects } = options;
  const history = new PlaceHistory();
  let shownTask: string | undefined;
  let queued = false;
  const listeners: (() => void)[] = [];
  const changed = () => listeners.forEach((listener) => listener());

  /**
   * Where the main area is, or undefined for no place: a page opening has
   * already closed the one before it (`shell.current` is empty meanwhile).
   */
  function where(): Place | undefined {
    const view = main.dataset.view;
    if (view === undefined) {
      const id = shell.current?.id;
      return id ? { kind: 'page', id } : undefined;
    }
    if (view === 'tasks') return { kind: 'tasks', task: shownTask };
    if (OVER_THE_PAGE.has(view)) return undefined;
    if (view === 'project-home') {
      const project = shell.selectedProject;
      return project ? { kind: 'view', name: view, project } : undefined;
    }
    return { kind: 'view', name: view };
  }

  /**
   * Notes where the main area is once the code that changed it has run, so
   * the steps in between (one view hidden, then the next shown) add nothing.
   */
  function track(): void {
    if (queued) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      const place = where();
      if (place) history.visit(place);
      changed();
    });
  }

  /** Whether a place can still be shown: a deleted page or task can't. */
  function usable(place: Place): boolean {
    if (place.kind === 'page') return shell.pagesById.has(place.id);
    if (place.kind === 'tasks') {
      return (
        place.task === undefined ||
        !shell.tasksReady ||
        shell.taskList.some((task) => task.id === place.task)
      );
    }
    if (place.name === 'project-home') {
      return anyProject(shell, place.project) !== undefined;
    }
    return true;
  }

  function open(place: Place): void {
    if (place.kind === 'page') shell.leaveForPage(place.id);
    else if (place.kind === 'tasks') shell.showTasks(place.task);
    else if (place.name === 'projects') projects.showProjects();
    else if (place.name !== 'project-home' || !place.project) {
      shell.showView(place.name);
    } else if (place.project === shell.selectedProject) projects.showHome();
    else projects.openHome(place.project);
  }

  function go(step: HistoryStep): void {
    if (!shell.connected) return;
    const { current } = history;
    // Back from a page's versions is that page again.
    const over = OVER_THE_PAGE.has(main.dataset.view ?? '');
    if (step === 'back' && over && current && usable(current)) {
      open(current);
      return;
    }
    // Past any place that shows already, so every press shows something.
    let place = history.step(step, usable);
    while (place && samePlace(place, where())) {
      place = history.step(step, usable);
    }
    if (place) open(place);
    changed();
  }

  const canStep = (step: HistoryStep) =>
    shell.connected && history.canStep(step, usable);

  // A project's home shows the new project's once another is chosen.
  projects.onSwitch(track);
  new MutationObserver(track).observe(main, {
    attributes: true,
    attributeFilter: ['data-view'],
  });

  document.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || dialogOpen()) return;
    const step = keyStep(event);
    if (!step) return;
    event.preventDefault();
    if (!event.repeat) go(step);
  });

  // Windows and Linux send the mouse's buttons through main instead, for
  // web tabs too; taking them here as well would step twice.
  document.addEventListener('mouseup', (event) => {
    if (!isMac() || dialogOpen()) return;
    const step = MOUSE_STEPS[event.button];
    if (!step) return;
    event.preventDefault();
    go(step);
  });

  shell.api.onHistoryStep((step) => {
    if (!dialogOpen()) go(step);
  });

  shell.commands.add(
    {
      id: 'history.back',
      title: 'Go back',
      keywords: ['previous', 'history', 'return'],
      enabled: () => canStep('back'),
      run: () => go('back'),
    },
    {
      id: 'history.forward',
      title: 'Go forward',
      keywords: ['next', 'history'],
      enabled: () => canStep('forward'),
      run: () => go('forward'),
    },
  );

  return {
    track,
    canStep,
    go,
    onChange: (listener) => listeners.push(listener),
    taskShown(id) {
      // A task that is gone shows the list instead.
      shownTask = id && usable({ kind: 'tasks', task: id }) ? id : undefined;
      track();
    },
  };
}

/** The step a key press means, as the Browser reads its back and forward keys. */
function keyStep(event: KeyboardEvent): HistoryStep | undefined {
  const shortcut = browserShortcut(
    {
      type: 'keyDown',
      key: event.key,
      control: event.ctrlKey,
      meta: event.metaKey,
      alt: event.altKey,
      shift: event.shiftKey,
    },
    isMac(),
  );
  return shortcut === 'back' || shortcut === 'forward' ? shortcut : undefined;
}

/** The mouse's back (4th) and forward (5th) buttons, as `MouseEvent.button`. */
const MOUSE_STEPS: Partial<Record<number, HistoryStep>> = {
  3: 'back',
  4: 'forward',
};
