import { RunId } from '@ariadne/contracts';
import type { RunSeen } from './channels.ts';

/** Seen questions kept; older ones belong to runs long answered. */
const MAX_SEEN = 1000;
/** Most questions one run can list at once that a window may report. */
const MAX_QUESTIONS = 100;
const MAX_QUESTION_CHARS = 100;

/** A `RunSeen` a window sent, or undefined when it is not one. */
export function parseRunSeen(value: unknown): RunSeen | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const { runId, questions } = value as Partial<Record<keyof RunSeen, unknown>>;
  if (!RunId.safeParse(runId).success || !Array.isArray(questions))
    return undefined;
  if (questions.length > MAX_QUESTIONS) return undefined;
  const valid = questions.every(
    (key): key is string =>
      typeof key === 'string' && key.length <= MAX_QUESTION_CHARS,
  );
  return valid
    ? { runId: runId as string, questions: [...questions] }
    : undefined;
}

/**
 * The questions the user has seen, kept by main for every window and by each
 * window for its badge, so a window that opens later or reloads counts the
 * same runs as the others.
 */
export class SeenQuestions {
  readonly #keys = new Set<string>();

  add(keys: readonly string[]): void {
    for (const key of keys) {
      this.#keys.delete(key);
      this.#keys.add(key);
    }
    for (const key of this.#keys) {
      if (this.#keys.size <= MAX_SEEN) break;
      this.#keys.delete(key);
    }
  }

  has(key: string): boolean {
    return this.#keys.has(key);
  }

  all(): string[] {
    return [...this.#keys];
  }
}
