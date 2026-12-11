import type { RunHarness, RunModel } from '@ariadne/contracts';
import type { Harness } from './harness.ts';

/** How long an empty model list is kept before the harness is asked again. */
const EMPTY_MODELS_MS = 60_000;

/**
 * The models each harness offers, its default first. Windows asking at once
 * share one answer, and a list is kept, so the picker does not start Codex
 * each time; an empty one only for a minute, until it is installed.
 */
export class ModelLists {
  readonly #harnesses: Record<RunHarness, Harness>;
  /** Each harness's models: a list on its way, or kept once it came. */
  readonly #lists = new Map<RunHarness, Promise<RunModel[]>>();

  constructor(harnesses: Record<RunHarness, Harness>) {
    this.#harnesses = harnesses;
  }

  of(harness: RunHarness): Promise<RunModel[]> {
    const kept = this.#lists.get(harness);
    if (kept) return kept;
    const asked = this.#harnesses[harness].models().then(
      (models) => {
        if (models.length === 0)
          setTimeout(
            () => this.#forget(harness, asked),
            EMPTY_MODELS_MS,
          ).unref();
        return models;
      },
      (error: unknown) => {
        this.#forget(harness, asked);
        throw error;
      },
    );
    this.#lists.set(harness, asked);
    return asked;
  }

  #forget(harness: RunHarness, list: Promise<RunModel[]>): void {
    if (this.#lists.get(harness) === list) this.#lists.delete(harness);
  }
}
