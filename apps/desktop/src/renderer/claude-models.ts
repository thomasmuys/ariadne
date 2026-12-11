import { CLAUDE_MODELS, type RunModel } from '@ariadne/contracts';
import type { AriadneBridge } from '../ipc.ts';
import { latestAnswer } from './latest-answer.ts';

/**
 * Claude's models as the user's own Claude Code lists them, for a picker
 * outside the assistant (Settings, a project's AI model). The current
 * family stands in until the list comes, or when the host can't be asked.
 */
export interface ClaudeModelList {
  /** The models to offer now, Claude Code's default first. */
  models(): readonly RunModel[];
  /**
   * Asks the host for the list; calls `changed` when an answer that is
   * still wanted differs from what is offered.
   */
  load(): void;
  /** Drops a list still on its way: the view closed. */
  drop(): void;
}

export function claudeModelList(
  api: Pick<AriadneBridge, 'call'>,
  changed: () => void,
): ClaudeModelList {
  let models: readonly RunModel[] = CLAUDE_MODELS;
  const lists = latestAnswer();
  return {
    models: () => models,
    load() {
      const asked = lists.ask();
      api.call('runs.models', { harness: 'claude' }).then(
        (answer) => {
          if (asked.stale() || answer.models.length === 0) return;
          if (sameModels(answer.models, models)) return;
          models = answer.models;
          changed();
        },
        () => {
          // The host is away: the current family stays on offer.
        },
      );
    },
    drop: () => lists.drop(),
  };
}

/** Whether two model lists name the same models in the same order. */
export function sameModels(
  a: readonly RunModel[],
  b: readonly RunModel[],
): boolean {
  return (
    a.length === b.length &&
    a.every((m, i) => m.id === b[i]?.id && m.label === b[i].label)
  );
}
