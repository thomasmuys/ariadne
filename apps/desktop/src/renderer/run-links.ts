import type { AgentRun } from '@ariadne/contracts';
import type { AriadneBridge } from '../ipc.ts';
import { RUN_STATUS_LABEL, RunList, runTime } from './runs.ts';

/** Whose runs a list shows: a task's, or a project's. */
export type RunFilter = { taskId: string } | { projectId: string };

export interface RunLinksOptions {
  api: Pick<AriadneBridge, 'call' | 'onHostEvent'>;
  /** Opens a run in the runs view. */
  openRun(id: string): void;
  /** The accessible name of the list. */
  label: string;
  /** Shown when there are no runs. */
  empty: string;
  /** Most runs shown, newest first. All when left out. */
  limit?: number;
}

export interface RunLinks {
  readonly element: HTMLElement;
  /**
   * Loads and shows the runs of `filter`, keeping them current as the host
   * reports changes. Undefined stops: late answers and events are dropped.
   */
  show(filter: RunFilter | undefined): Promise<void>;
  /** Loads the shown filter's runs again, for example after a reconnect. */
  refresh(): Promise<void>;
}

export function matches(filter: RunFilter, run: AgentRun): boolean {
  return 'taskId' in filter
    ? run.taskId === filter.taskId
    : run.projectId === filter.projectId;
}

function sameFilter(a: RunFilter | undefined, b: RunFilter | undefined) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * A short list of runs, each opening in the runs view: a task's runs in its
 * detail, a project's latest on its home. A fetched list and pushed changes
 * may land in any order; the copy of a run updated last wins.
 */
export function createRunLinks({
  api,
  openRun,
  label,
  empty,
  limit,
}: RunLinksOptions): RunLinks {
  const element = document.createElement('ul');
  element.className = 'run-links';
  element.setAttribute('aria-label', label);
  let filter: RunFilter | undefined;
  let runs = new RunList();
  /** False until the shown filter's first list arrives. */
  let loaded = false;
  /** Bumped by every fetch and by every change of filter. */
  let sequence = 0;
  /** The fetch on its way for the shown filter, so redraws don't repeat it. */
  let pending: Promise<void> | undefined;

  /** A redraw waits while a button is down, so the click lands. */
  let pressing = false;
  let renderLater = false;
  element.addEventListener('pointerdown', () => (pressing = true));
  const release = () => {
    if (!pressing) return;
    pressing = false;
    setTimeout(() => {
      if (renderLater) render();
    });
  };
  document.addEventListener('pointerup', release, true);
  document.addEventListener('pointercancel', release, true);

  function item(text: string): HTMLLIElement {
    const li = document.createElement('li');
    li.className = 'hint run-links-empty';
    li.textContent = text;
    return li;
  }

  function render(): void {
    if (pressing) {
      renderLater = true;
      return;
    }
    renderLater = false;
    if (!filter) {
      element.replaceChildren();
      return;
    }
    if (!loaded) {
      element.replaceChildren(item('Loading…'));
      return;
    }
    const focused = element.contains(document.activeElement)
      ? (document.activeElement as HTMLElement).dataset['runId']
      : undefined;
    const shown = runs.shown(undefined).filter((run) => matches(filter!, run));
    const cut = limit === undefined ? shown : shown.slice(0, limit);
    element.replaceChildren(
      ...cut.map((run) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'run-link';
        button.dataset['runId'] = run.id;
        // The home finds a focused item again by this key after a redraw.
        button.dataset['focusKey'] = `run:${run.id}`;
        const title = document.createElement('span');
        title.className = 'run-link-title';
        title.textContent = run.title;
        const status = document.createElement('span');
        status.className = `run-badge status-${run.status}`;
        status.textContent = RUN_STATUS_LABEL[run.status];
        const time = document.createElement('span');
        time.className = 'run-link-time';
        time.textContent = runTime(run.createdAt);
        button.append(title, status, time);
        button.addEventListener('click', () => openRun(run.id));
        const li = document.createElement('li');
        li.append(button);
        return li;
      }),
    );
    if (cut.length === 0) element.append(item(empty));
    if (focused)
      element
        .querySelector<HTMLElement>(`[data-run-id="${CSS.escape(focused)}"]`)
        ?.focus();
  }

  function load(): Promise<void> {
    const wanted = filter;
    if (!wanted) return Promise.resolve();
    if (pending) return pending;
    const mine = ++sequence;
    // Set before the fetch can settle, so `finally` compares the right one.
    let fetching: Promise<void> | undefined = undefined;
    fetching = (async () => {
      try {
        const list = await api.call('runs.list', wanted);
        if (mine !== sequence || !sameFilter(wanted, filter)) return;
        for (const run of list) runs.put(run);
        loaded = true;
        render();
      } catch (error) {
        // Not "Loading…" forever: show what is known; a reconnect loads again.
        if (mine === sequence && !loaded) {
          loaded = true;
          render();
        }
        throw error;
      } finally {
        if (pending === fetching) pending = undefined;
      }
    })();
    pending = fetching;
    return fetching;
  }

  api.onHostEvent((event) => {
    if (event.event !== 'runs.changed' || !filter) return;
    const { run } = event.data;
    if (!matches(filter, run)) return;
    // Before the first list, the list itself brings it.
    if (runs.put(run) && loaded) render();
  });

  return {
    element,
    async show(next) {
      // The same list again: only a list that never arrived loads again.
      if (sameFilter(next, filter)) {
        if (next && !loaded) await load();
        return;
      }
      filter = next;
      sequence += 1;
      pending = undefined;
      runs = new RunList();
      loaded = false;
      render();
      if (next) await load();
    },
    refresh: load,
  };
}
