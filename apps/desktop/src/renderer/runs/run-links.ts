import { attentionRuns, type AgentRun } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { holdWhilePressed } from '../press-guard.ts';
import { RunList } from './state/run-list.ts';
import { runTime } from './run-time.ts';
import { runBadge } from './state/run-text.ts';
import { el } from '../dom.ts';
import { latestAnswer } from '../latest-answer.ts';

/**
 * Which runs a list shows: a task's (those started for it, and `madeFrom`,
 * the run whose plan made it), a project's, or those that need a look (wait
 * on the user, or ended after `attentionSince`, an ISO time), which the host
 * picks and caps.
 */
type RunFilter =
  | { taskId: string; madeFrom?: string }
  | { projectId: string }
  | { attentionSince: string };

export interface RunLinksOptions {
  api: Pick<AriadneBridge, 'call' | 'onHostEvent'>;
  /** Opens a run in the runs view. */
  openRun(id: string): void;
  /** The accessible name of the list. */
  label: string;
  /** Shown when there are no runs. */
  empty: string;
  /** Most runs shown. All when left out. */
  limit?: number;
}

export interface RunLinks {
  readonly element: HTMLElement;
  /**
   * Loads and shows the runs of `filter`, keeping them current as the host
   * reports changes. Undefined stops: late answers and events are dropped.
   * The same filter again only redraws, and loads if no list arrived yet.
   */
  show(filter: RunFilter | undefined): Promise<void>;
  /** Loads the shown filter's runs again, for example after a reconnect. */
  refresh(): Promise<void>;
}

function matches(filter: RunFilter, run: AgentRun): boolean {
  if ('taskId' in filter)
    return run.taskId === filter.taskId || run.id === filter.madeFrom;
  if ('projectId' in filter) return run.projectId === filter.projectId;
  // Any run may come to need a look; `ordered` leaves out those that don't.
  return true;
}

/** What a run's row says of how it relates to the filter's task, if anything. */
function noteOf(filter: RunFilter, run: AgentRun): string | undefined {
  return 'madeFrom' in filter && run.id === filter.madeFrom
    ? 'Its plan made this task'
    : undefined;
}

/** The filter's runs in the order they show: newest first, or by attention. */
function ordered(filter: RunFilter, runs: AgentRun[]): AgentRun[] {
  return 'attentionSince' in filter
    ? attentionRuns(runs, filter.attentionSince)
    : runs;
}

function fetchRuns(
  api: RunLinksOptions['api'],
  filter: RunFilter,
): Promise<AgentRun[]> {
  if ('attentionSince' in filter)
    return api.call('runs.attention', { since: filter.attentionSince });
  // The host adds the run that made the task itself.
  return api.call(
    'runs.list',
    'taskId' in filter ? { taskId: filter.taskId } : filter,
  );
}

/** Calls `reload` when what waits on the user changes, in any window. */
function onNeedsYouChanged(
  api: RunLinksOptions['api'],
  reload: () => void,
): void {
  api.onHostEvent((event) => {
    if (event.event === 'needsYou.changed') reload();
  });
}

function sameFilter(a: RunFilter | undefined, b: RunFilter | undefined) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * One run in the list: its title, badge and start time, opening the run.
 * `note` says how it relates to what lists it, such as having made a task.
 */
function runLink(
  run: AgentRun,
  openRun: (id: string) => void,
  note?: string,
): HTMLLIElement {
  const button = el('button');
  button.type = 'button';
  button.className = 'run-link';
  button.dataset['runId'] = run.id;
  // The home finds a focused item again by this key after a redraw.
  button.dataset['focusKey'] = `run:${run.id}`;
  const title = el('span');
  title.className = 'run-link-title';
  title.textContent = run.title;
  const status = el('span');
  const badge = runBadge(run);
  status.className = badge.className;
  status.textContent = badge.text;
  const time = el('span');
  time.className = 'run-link-time';
  time.textContent = runTime(run.createdAt);
  button.append(title, status, time);
  if (note)
    button.append(
      el('span', { className: 'run-link-note', textContent: note }),
    );
  button.addEventListener('click', () => openRun(run.id));
  const li = el('li');
  li.append(button);
  return li;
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
  const element = el('ul', { className: 'run-links' });
  element.setAttribute('aria-label', label);
  let filter: RunFilter | undefined;
  let runs = new RunList();
  /** False until the shown filter's first list arrives. */
  let loaded = false;
  /** Every fetch asks anew; every change of filter drops it. */
  const lists = latestAnswer();
  /** The fetch on its way for the shown filter, so redraws don't repeat it. */
  let pending: Promise<void> | undefined;
  /** Changes pushed while that fetch is on its way, to keep on top of its answer. */
  let pushed: RunList | undefined;

  const guard = holdWhilePressed(element, render);

  function item(text: string): HTMLLIElement {
    const li = el('li', {
      className: 'hint run-links-empty',
      textContent: text,
    });
    return li;
  }

  function render(): void {
    if (guard.held()) return;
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
    const shown = ordered(
      filter,
      runs.shown(undefined).filter((run) => matches(filter!, run)),
    );
    const cut = limit === undefined ? shown : shown.slice(0, limit);
    element.replaceChildren(
      ...cut.map((run) => runLink(run, openRun, noteOf(filter!, run))),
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
    const mine = lists.ask();
    const pushedDuring = new RunList();
    pushed = pushedDuring;
    const fetching: Promise<void> = (async () => {
      try {
        const list = await fetchRuns(api, wanted);
        if (mine.stale() || !sameFilter(wanted, filter)) return;
        // The answer replaces what is held: a run that left the host's
        // answer while the app was away (answered, reviewed) must go too.
        const next = new RunList();
        for (const run of list) next.put(run);
        for (const run of pushedDuring.shown(undefined)) next.put(run);
        runs = next;
        loaded = true;
        render();
      } catch (error) {
        // Not "Loading…" forever: show what is known; a reconnect loads again.
        if (!mine.stale() && !loaded) {
          loaded = true;
          render();
        }
        throw error;
      }
    })().finally(() => {
      if (pending === fetching) pending = undefined;
      if (pushed === pushedDuring) pushed = undefined;
    });
    pending = fetching;
    return fetching;
  }

  // Something was marked done: ask again (older answers go stale).
  onNeedsYouChanged(api, () => {
    if (!filter || !('attentionSince' in filter) || !loaded) return;
    pending = undefined;
    load().catch(() => undefined);
  });
  api.onHostEvent((event) => {
    if (event.event !== 'runs.changed' || !filter) return;
    const { run } = event.data;
    if (!matches(filter, run)) return;
    pushed?.put(run);
    // Only runs that need a look, or did: the others would pile up unseen.
    if (
      'attentionSince' in filter &&
      !runs.get(run.id) &&
      attentionRuns([run], filter.attentionSince).length === 0
    )
      return;
    // Before the first list, the list itself brings it.
    if (runs.put(run) && loaded) render();
  });

  return {
    element,
    async show(next) {
      // The same list again: only a list that never arrived loads again.
      // It redraws, since the times it shows may have moved on.
      if (sameFilter(next, filter)) {
        render();
        if (next && !loaded) await load();
        return;
      }
      filter = next;
      lists.drop();
      pending = undefined;
      pushed = undefined;
      runs = new RunList();
      loaded = false;
      render();
      if (next) await load();
    },
    refresh: load,
  };
}
