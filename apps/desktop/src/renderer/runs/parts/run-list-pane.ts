import { toReview, type AgentRun } from '@ariadne/contracts';
import { nameOf } from '../../connection-names.ts';
import { createEmptyState } from '../../empty-state.ts';
import { runTime } from '../run-time.ts';
import { agentLabel, runBadge } from '../state/run-text.ts';
import type { RunsContext } from './context.ts';
import { el } from '../../dom.ts';
import { holdWhilePressed } from '../../press-guard.ts';

export interface RunListPane {
  readonly element: HTMLElement;
  render(): void;
  /** Fetches the shown project's runs and draws them. */
  load(): Promise<void>;
  /** Drops the answer of a fetch on its way. */
  cancel(): void;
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
  const element = el('nav', { className: 'runs-side' }, listElement);
  element.setAttribute('aria-label', 'Runs');
  /** Bumped by every list fetch, and by leaving the view. */
  let sequence = 0;
  /**
   * The project whose list arrived last (null for all of them). Until the
   * shown project's list arrives, no runs means not known yet.
   */
  let loadedFor: string | null | undefined;
  const guard = holdWhilePressed(area, render);
  const sentence = (where: string) =>
    `No runs ${where}yet. Start a coding agent, such as Claude Code, Codex or Gemini CLI, on a task or a prompt, and its runs show here.`;
  const empty = createEmptyState({
    text: sentence(''),
    action: { label: 'New run', run: startNew },
    compact: true,
  });

  /** The empty state once the shown list is known; left in place if there. */
  function renderEmpty(projectId: string | undefined): void {
    if ((projectId ?? null) !== loadedFor) {
      listElement.replaceChildren();
      return;
    }
    empty.say(sentence(projectId === undefined ? '' : 'in this project '));
    // Replacing it would take focus off New run under a keyboard user.
    if (
      listElement.firstChild !== empty.element ||
      listElement.childNodes.length > 1
    )
      listElement.replaceChildren(empty.element);
  }

  function render(): void {
    if (guard.held()) return;
    const focused = (document.activeElement as HTMLElement | null)?.dataset[
      'runId'
    ];
    const shown = context.list.shown(context.selectedProject());
    const all = context.selectedProject() === undefined;
    const review = shown.filter(toReview);
    // The queue in the order it runs: oldest first.
    const queued = shown.filter((run) => run.status === 'queued').reverse();
    const rest = shown.filter(
      (run) => run.status !== 'queued' && !toReview(run),
    );
    if (shown.length === 0) {
      renderEmpty(context.selectedProject());
      return;
    }
    const grouped = review.length > 0 || queued.length > 0;
    const group = (name: string, runs: AgentRun[], empty?: string) => {
      const ul = el(
        'ul',
        { className: 'runs-list' },
        ...runs.map((run) => runItem(context, run, all, select)),
      );
      if (runs.length === 0 && empty)
        ul.append(
          el('li', { className: 'hint runs-empty', textContent: empty }),
        );
      if (!grouped) {
        ul.setAttribute('aria-label', name);
        return [ul];
      }
      const heading = el('h2', {
        className: 'runs-group',
        textContent: `${name} (${runs.length})`,
      });
      return [heading, ul];
    };
    listElement.replaceChildren(
      ...(review.length > 0 ? group('To review', review) : []),
      ...(queued.length > 0 ? group('Queued', queued) : []),
      ...group('Runs', rest, grouped ? 'None.' : undefined),
    );
    if (focused)
      listElement
        .querySelector<HTMLElement>(`[data-run-id="${CSS.escape(focused)}"]`)
        ?.focus();
  }

  return {
    element,
    render,
    async load() {
      const mine = ++sequence;
      const projectId = context.selectedProject();
      const runs = await context.api.call(
        'runs.list',
        projectId === undefined ? {} : { projectId },
      );
      if (mine !== sequence || !context.visible) return;
      for (const run of runs) context.list.put(run);
      loadedFor = projectId ?? null;
      render();
      loaded();
    },
    cancel() {
      sequence += 1;
    },
  };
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

/** Which agent the other run of a pair uses, so a pair reads as one. */
function pairText(context: RunsContext, run: AgentRun): string {
  const other = run.pairedWith ? context.list.get(run.pairedWith) : undefined;
  return other ? ` · paired with ${agentLabel(other)}` : '';
}
