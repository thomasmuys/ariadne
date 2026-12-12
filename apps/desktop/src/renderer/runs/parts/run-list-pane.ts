import { toReview, type AgentRun } from '@ariadne/contracts';
import { nameOf } from '../../connection-names.ts';
import { createEmptyState } from '../../empty-state.ts';
import { runTime } from '../run-time.ts';
import { agentLabel, runBadge } from '../state/run-text.ts';
import type { RunsContext } from './context.ts';
import { el } from '../../dom.ts';
import { holdWhilePressed } from '../../press-guard.ts';
import {
  createVirtualList,
  markPosition,
} from '../../virtual-list/virtual-list.ts';
import { latestAnswer } from '../../latest-answer.ts';
import {
  createRunListFiltering,
  type RunListFiltering,
} from './run-list-filtering.ts';

export interface RunListPane {
  readonly element: HTMLElement;
  render(): void;
  /** Fetches the shown project's runs and draws them. */
  load(): Promise<void>;
  /** Drops the answer of a fetch on its way. */
  cancel(): void;
  /** Its filters and Find runs box. */
  readonly filtering: RunListFiltering;
}

interface RunListPaneOptions {
  context: RunsContext;
  /** Where a pressed button holds back redraws: the whole view. */
  area: HTMLElement;
  select(id: string): void;
  /** Opens the new run form, empty, with focus in it. */
  startNew(): void;
  /** A fetched list arrived: the run shown may have news, or its pair. */
  loaded(): void;
}

/** The side list of runs: to review, queued, and the rest. */
export function createRunListPane({
  context,
  area,
  select,
  startNew,
  loaded,
}: RunListPaneOptions): RunListPane {
  const listElement = el('div', { className: 'runs-groups' });
  const filtering = createRunListFiltering(context, render, () => {
    listElement
      .querySelector<HTMLElement>('.runs-item[aria-current="true"]')
      ?.focus();
  });
  const element = el(
    'nav',
    { className: 'runs-side' },
    filtering.element,
    listElement,
  );
  element.setAttribute('aria-label', 'Runs');
  /** Every list fetch asks anew; leaving the view drops it. */
  const lists = latestAnswer();
  /**
   * The project whose list arrived last (null for all of them). Until the
   * shown project's list arrives, no runs means not known yet.
   */
  let loadedFor: string | null | undefined;
  const guard = holdWhilePressed(area, render);
  const restList = createRestList(context, select);
  const empty = createNoRuns(startNew);
  /** The empty state once the shown list is known; left in place if there. */
  function renderEmpty(projectId: string | undefined): void {
    if ((projectId ?? null) !== loadedFor) listElement.replaceChildren();
    else showOnly(listElement, empty(projectId));
  }

  function render(): void {
    if (guard.held()) return;
    const focused = (document.activeElement as HTMLElement | null)?.dataset[
      'runId'
    ];
    const runs = filtering.filtered();
    filtering.describe(runs);
    const { shown } = runs;
    const all = context.selectedProject() === undefined;
    const review = shown.filter(toReview);
    // The queue in the order it runs: oldest first.
    const queued = shown.filter((run) => run.status === 'queued').reverse();
    const others = shown.filter(
      (run) => run.status !== 'queued' && !toReview(run),
    );
    const stand = filtering.emptyState(runs);
    if (stand) {
      showOnly(listElement, stand);
      return;
    }
    if (shown.length === 0) {
      renderEmpty(context.selectedProject());
      return;
    }
    const grouped = review.length > 0 || queued.length > 0;
    const group = (name: string, count: number, ul: HTMLElement) => {
      if (!grouped) {
        ul.setAttribute('aria-label', name);
        return [ul];
      }
      ul.removeAttribute('aria-label');
      const heading = el('h2', {
        className: 'runs-group',
        textContent: `${name} (${count})`,
      });
      return [heading, ul];
    };
    const plain = (name: string, runs: AgentRun[]) =>
      runs.length === 0
        ? []
        : group(
            name,
            runs.length,
            el(
              'ul',
              { className: 'runs-list' },
              ...runs.map((run) => runItem(context, run, all, select)),
            ),
          );
    restList.show(others, all);
    if (others.length === 0 && grouped)
      restList.element.append(
        el('li', { className: 'hint runs-empty', textContent: 'None.' }),
      );
    const parts = [
      ...plain('To review', review),
      ...plain('Queued', queued),
      ...group('Runs', others.length, restList.element),
    ];
    // The long list stays in place when it is all there is, with the focus.
    const same =
      listElement.children.length === parts.length &&
      parts.every((part, at) => listElement.children[at] === part);
    if (!same) listElement.replaceChildren(...parts);
    if (focused)
      listElement
        .querySelector<HTMLElement>(`[data-run-id="${CSS.escape(focused)}"]`)
        ?.focus();
  }

  return {
    element,
    render,
    async load() {
      const mine = lists.ask();
      const projectId = context.selectedProject();
      const runs = await context.api.call(
        'runs.list',
        projectId === undefined ? {} : { projectId },
      );
      if (mine.stale() || !context.visible) return;
      for (const run of runs) context.list.put(run);
      loadedFor = projectId ?? null;
      render();
      loaded();
      await filtering.loaded();
    },
    cancel() {
      lists.drop();
      filtering.cancel();
    },
    filtering,
  };
}

/** What a list of no runs at all says, for the project shown or all. */
function createNoRuns(
  startNew: () => void,
): (projectId: string | undefined) => HTMLElement {
  const sentence = (where: string) =>
    `No runs ${where}yet. Start a coding agent, such as Claude Code, Codex or Gemini CLI, on a task or a prompt, and its runs show here.`;
  const empty = createEmptyState({
    text: sentence(''),
    action: { label: 'New run', run: startNew },
    compact: true,
  });
  return (projectId) => {
    empty.say(sentence(projectId === undefined ? '' : 'in this project '));
    return empty.element;
  };
}

/**
 * Shows `stand` alone in `list`. One already there stays in place, so its
 * button keeps the keyboard.
 */
function showOnly(list: HTMLElement, stand: HTMLElement): void {
  if (list.firstChild !== stand || list.childNodes.length > 1)
    list.replaceChildren(stand);
}

/** A run's row: its title, badge, when, agent and maybe its project. */
function runItem(
  context: RunsContext,
  run: AgentRun,
  all: boolean,
  select: (id: string) => void,
): HTMLLIElement {
  const badge = runBadge(run);
  const project = all
    ? context.projects().find((p) => p.id === run.projectId)
    : undefined;
  const button = el(
    'button',
    { type: 'button', className: 'runs-item' },
    el('span', { className: 'runs-item-title', textContent: run.title }),
    el(
      'span',
      { className: 'runs-item-meta' },
      el('span', { className: badge.className, textContent: badge.text }),
      ` ${runTime(run.createdAt)} · ${nameOf(run.connection)}`,
      pairText(context, run),
      all && run.projectId ? ` · ${project ? project.name : ''}` : '',
    ),
  );
  button.dataset['runId'] = run.id;
  button.setAttribute('aria-current', String(run.id === context.selected));
  button.addEventListener('click', () => select(run.id));
  return el('li', {}, button);
}

/**
 * The last group of the list, every run not to review or queued: it can
 * grow long, so it draws only the rows in view.
 */
function createRestList(
  context: RunsContext,
  select: (id: string) => void,
): { element: HTMLElement; show(runs: AgentRun[], all: boolean): void } {
  const element = el('ul', { className: 'runs-list' });
  let shown = { runs: [] as AgentRun[], all: false };
  const rows = createVirtualList<AgentRun>({
    container: element,
    key: (run) => run.id,
    // Clearing filters can return focus to a run far outside the viewport.
    keep: () => [context.selected],
    render: (run, index) => {
      return markPosition(
        runItem(context, run, shown.all, select),
        index,
        shown.runs.length,
      );
    },
    spacer: () => el('li'),
    // A row of title and two lines of details, in runs.css.
    rowHeight: 68,
  });
  return {
    element,
    show(runs, all) {
      shown = { runs, all };
      rows.setItems(runs);
    },
  };
}

/** Which agent the other run of a pair uses, so a pair reads as one. */
function pairText(context: RunsContext, run: AgentRun): string {
  const other = run.pairedWith ? context.list.get(run.pairedWith) : undefined;
  return other ? ` · paired with ${agentLabel(other)}` : '';
}
