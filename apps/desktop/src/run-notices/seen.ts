import { RunId } from '@ariadne/contracts';
import type { RunSeen } from './channels.ts';

/** A `RunSeen` a window sent, or undefined when it is not one. */
export function parseRunSeen(value: unknown): RunSeen | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const { runId } = value as Partial<Record<keyof RunSeen, unknown>>;
  return RunId.safeParse(runId).success
    ? { runId: runId as string }
    : undefined;
}
