import { isRunLive, toReview, type AgentRun } from '@ariadne/contracts';
import { armOnce } from '../../armed-button.ts';
import { el } from '../../dom.ts';
import { agentLabel, runBadge } from '../state/run-text.ts';
import type { RunsContext } from './context.ts';
import { reviewDetails } from './review-details.ts';

export interface ComparePane {
  readonly element: HTMLElement;
  /** Shows `run` beside the other run of its pair. */
  render(run: AgentRun): void;
  /** Another run is shown: forget what was loaded. */
  clear(): void;
  /** The view is left: drop loads on their way. */
  cancel(): void;
  setConnected(): void;
}

interface ComparePaneOptions {
  context: RunsContext;
  /** A run the host sent back: the kept one, or the other once loaded. */
  runChanged(run: AgentRun): void;
}

/** Whether a run still works or waits its turn: no changes to show yet. */
const working = (run: AgentRun) =>
  run.status === 'queued' || isRunLive(run.status);

const errorText = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/**
 * The two runs of a pair side by side: each agent's summary, tests and diff,
 * with Keep this one, which keeps that run's branch and discards the other.
 */
export function createComparePane({
  context,
  runChanged,
}: ComparePaneOptions): ComparePane {
  const note = el('p', { className: 'hint run-compare-note' });
  /** The run being kept, while the host works on it. */
  let keeping: string | undefined;
  /** The other run asked for, when the view did not know it. */
  let fetching: string | undefined;
  const keepRun = (run: AgentRun) => void keep(run).catch(context.onError);
  const sides = [
    createSide(context, keepRun),
    createSide(context, keepRun),
  ] as const;
  const element = el(
    'div',
    { className: 'run-compare' },
    note,
    el(
      'div',
      { className: 'run-compare-columns' },
      ...sides.map((side) => side.element),
    ),
  );

  async function keep(run: AgentRun): Promise<void> {
    if (keeping !== undefined || !context.connected) return;
    keeping = run.id;
    redraw();
    try {
      const kept = await context.api.call('runs.keep', { id: run.id });
      runChanged(kept);
      context.onNotice(
        `Kept the branch ${kept.branch ?? ''} and discarded the other run.`,
      );
    } finally {
      keeping = undefined;
      redraw();
    }
  }

  /** Redraws the pair shown, as after a keep or a reconnect. */
  function redraw(): void {
    const run = context.selected ? context.list.get(context.selected) : null;
    if (run?.pairedWith) render(run);
  }

  /** Asks the host for the other run when the view does not know it. */
  function fetchOther(id: string): void {
    if (fetching === id) return;
    fetching = id;
    context.api.call('runs.get', { id, after: Number.MAX_SAFE_INTEGER }).then(
      ({ run }) => {
        if (fetching === id && context.visible) runChanged(run);
      },
      (error: unknown) => {
        if (fetching !== id || !context.visible) return;
        note.textContent = `The other run could not be loaded: ${errorText(error)}`;
      },
    );
  }

  function render(run: AgentRun): void {
    const other = run.pairedWith ? context.list.get(run.pairedWith) : null;
    if (!run.pairedWith || !other) {
      for (const side of sides) side.element.hidden = true;
      note.hidden = run.pairedWith === null;
      if (run.pairedWith) {
        note.textContent = 'Loading the other run…';
        fetchOther(run.pairedWith);
      }
      return;
    }
    const ready = !working(run) && !working(other);
    const canKeep = toReview(run) && toReview(other);
    note.textContent = !ready
      ? 'Both runs show here side by side once they stop working.'
      : canKeep
        ? 'Keep the better one: its branch stays, and the other run’s branch and changes are discarded.'
        : '';
    note.hidden = note.textContent === '';
    const busy = keeping !== undefined || !context.connected;
    [run, other].forEach((shown, i) => {
      sides[i]!.render(shown, { ready, canKeep, busy });
    });
  }

  return {
    element,
    render,
    clear() {
      fetching = undefined;
      for (const side of sides) side.clear();
    },
    cancel() {
      fetching = undefined;
      for (const side of sides) side.clear();
    },
    setConnected: redraw,
  };
}

/** How a side is drawn: whether both runs stopped, and can be kept. */
interface Drawn {
  ready: boolean;
  canKeep: boolean;
  /** A keep is on its way, or the host is away. */
  busy: boolean;
}

/**
 * One run of the pair: its agent, where its work stands, Keep this one and
 * its changes. Made once, so a redraw never replaces the button in use.
 */
function createSide(context: RunsContext, keep: (run: AgentRun) => void) {
  const heading = el('h3', { className: 'run-compare-agent' });
  const badge = el('span');
  const keepButton = el('button', {
    type: 'button',
    className: 'run-compare-keep primary',
    textContent: 'Keep this one',
  });
  const body = el('div', { className: 'run-compare-body' });
  const element = el(
    'section',
    { className: 'run-compare-side' },
    el('div', { className: 'run-compare-head' }, heading, badge),
    keepButton,
    body,
  );
  element.hidden = true;
  let shown: AgentRun | undefined;
  /** What the body was loaded for: run, review and last end. */
  let loadedKey = '';
  /** Bumped when the side's run or its review changes. */
  let sequence = 0;
  armOnce(keepButton, {
    armedText: 'Click again to keep',
    onConfirm: () => {
      if (shown) keep(shown);
    },
  });

  function clear(): void {
    sequence += 1;
    loadedKey = '';
    body.replaceChildren();
  }

  function load(run: AgentRun): void {
    const key = `${run.id}|${run.review}|${run.endedAt}`;
    if (key === loadedKey) return;
    loadedKey = key;
    const mine = ++sequence;
    if (run.review === 'discarded') {
      body.replaceChildren(
        el('p', {
          className: 'hint',
          textContent: 'Discarded: its branch and changes are gone.',
        }),
      );
      return;
    }
    body.replaceChildren(
      el('p', { className: 'hint', textContent: 'Loading changes…' }),
    );
    context.api.call('runs.review', { id: run.id }).then(
      (details) => {
        if (mine === sequence && context.visible)
          body.replaceChildren(...reviewDetails(details));
      },
      (error: unknown) => {
        if (mine !== sequence || !context.visible) return;
        loadedKey = '';
        body.replaceChildren(
          el('p', {
            className: 'run-error',
            textContent: `The changes could not be loaded: ${errorText(error)}`,
          }),
        );
      },
    );
  }

  return {
    element,
    render(run: AgentRun, { ready, canKeep, busy }: Drawn) {
      shown = run;
      element.hidden = false;
      const label = agentLabel(run);
      heading.textContent = label;
      element.setAttribute('aria-label', label);
      const state = runBadge(run);
      badge.className = state.className;
      badge.textContent = state.text;
      keepButton.hidden = !canKeep;
      keepButton.disabled = busy;
      if (ready) load(run);
      else clear();
    },
    clear,
  };
}
