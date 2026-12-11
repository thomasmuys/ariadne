import type { AgentRun, HostEvent, RunLimit } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { el } from '../dom.ts';
import { latestAnswer } from '../latest-answer.ts';
import { resetWhen } from './reset-time.ts';

export interface RunLimitLine {
  readonly element: HTMLElement;
  /** Says which limit stopped `run`, if one did; asks again for a new run. */
  show(run: AgentRun): void;
  /** Asks again, as after the host restarted. */
  refresh(): void;
}

/** What a run's header says about the limit that stopped it. */
export function runLimitText(limit: RunLimit, now: Date): string {
  const reached = `Usage limit reached: ${limit.window}.`;
  if (limit.resetsAt === null)
    return `${reached} Reply once it resets to continue.`;
  const when = resetWhen(limit.resetsAt, now);
  return Date.parse(limit.resetsAt) > now.getTime()
    ? `${reached} Resets ${when}; reply then to continue.`
    : `${reached} It reset ${when}: reply to continue.`;
}

/**
 * One line in a run's header for a run a plan's usage limit stopped:
 * which window, and when it resets. Hidden for every other run.
 */
export function createRunLimitLine({
  api,
  now = () => new Date(),
}: {
  api: Pick<AriadneBridge, 'call' | 'onHostEvent'>;
  now?: () => Date;
}): RunLimitLine {
  const element = el('p', { className: 'run-folder run-limit' });
  element.hidden = true;
  /** The failed run shown; undefined while the run shown didn't fail. */
  let shown: string | undefined;
  const loads = latestAnswer(() => shown !== undefined);

  function render(limit: RunLimit | null): void {
    element.hidden = limit === null;
    element.textContent = limit ? runLimitText(limit, now()) : '';
  }

  function load(): void {
    if (shown === undefined) return;
    const asked = loads.ask();
    api
      .call('usage.runLimit', { id: shown })
      .then((limit) => {
        if (!asked.stale()) render(limit);
      })
      .catch(() => {
        // An extra on the header: without it, the run's error still says.
        if (!asked.stale()) render(null);
      });
  }

  api.onHostEvent((event: HostEvent) => {
    if (event.event === 'usage.limitsChanged') load();
  });

  return {
    element,
    show(run) {
      const failed =
        run.status === 'failed' &&
        (run.harness === 'claude' || run.harness === 'codex')
          ? run.id
          : undefined;
      if (failed === shown) return;
      shown = failed;
      loads.drop();
      render(null);
      load();
    },
    refresh: load,
  };
}
