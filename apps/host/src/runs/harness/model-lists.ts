import {
  CLAUDE_MODELS,
  type RunHarness,
  type RunModel,
} from '@ariadne/contracts';
import type { Harness } from './harness.ts';

/**
 * What a harness offers while it can't list its own models: Claude's
 * current family, so its pickers are never empty.
 */
const FALLBACKS: Partial<Record<RunHarness, readonly RunModel[]>> = {
  claude: CLAUDE_MODELS,
};

/** How long an empty model list is kept before the harness is asked again. */
const EMPTY_MODELS_MS = 60_000;

/**
 * The models each harness offers, its default first. Windows asking at once
 * share one answer, and a list is kept, so the picker does not start Codex
 * each time; an empty one only for a minute, until it is installed or
 * signed in. A harness with a fallback (Claude's current family) offers it
 * while its own list is empty, and is asked again a minute later too.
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
        if (models.length > 0) return models;
        this.#forgetLater(harness, asked);
        return [...(FALLBACKS[harness] ?? [])];
      },
      (error: unknown) => {
        const fallback = FALLBACKS[harness];
        if (!fallback) {
          this.#forget(harness, asked);
          throw error;
        }
        this.#forgetLater(harness, asked);
        return [...fallback];
      },
    );
    this.#lists.set(harness, asked);
    return asked;
  }

  /**
   * Asks `harness` again at the next `of`: its sign-in changed, so the
   * models it offers may have too.
   */
  forget(harness: RunHarness): void {
    this.#lists.delete(harness);
  }

  #forgetLater(harness: RunHarness, list: Promise<RunModel[]>): void {
    setTimeout(() => this.#forget(harness, list), EMPTY_MODELS_MS).unref();
  }

  #forget(harness: RunHarness, list: Promise<RunModel[]>): void {
    if (this.#lists.get(harness) === list) this.#lists.delete(harness);
  }
}
