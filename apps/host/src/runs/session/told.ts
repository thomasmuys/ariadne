import type { Told, ToldInstructions } from '@ariadne/contracts';
import { agentFiles } from '../../project-context/agent-files.ts';
import { withInstructions, type Harness } from '../harness/harness.ts';
import { readTold } from '../../project-context/told-json.ts';
import type { RunRow } from '../records/records.ts';
import {
  CUT_TEXT,
  type InstructionsOf,
  type RunInstructions,
} from './session-text.ts';

/*
 * What a run's agent is told of its project at each start and resume, and
 * the record of it that What it was told shows.
 */

export const CHANGED_TEXT =
  'The project’s instructions changed since the agent last got them: it gets the new version with this message.';

export const SENT_TEXT =
  'Sent the agent the project’s instructions as they are now.';

const REMOVED_SINCE_TEXT =
  'The project’s instructions were removed since the agent last got them: it goes on without them.';

export const REMOVED_TEXT =
  'Told the agent that the project’s instructions were removed.';

/**
 * The message telling a run's agent its project's instructions as they are
 * now (`now`, from `InstructionsOf`), in place of what it got earlier, or
 * that they were removed.
 */
export function instructionsUpdate(
  now: { text: string; told: ToldInstructions } | undefined,
): { text: string; told: ToldInstructions | null; note: string } {
  if (!now)
    return {
      text: 'The user removed this project’s instructions in Ariadne. Stop following the project instructions you got earlier; the repository’s own instruction files still apply.',
      told: null,
      note: REMOVED_TEXT,
    };
  return {
    text: `The user changed this project’s instructions in Ariadne. From now on, follow this version in place of the one you got earlier.\n\n${now.text}`,
    told: now.told,
    note: SENT_TEXT,
  };
}

/** What one start or resume of a run's agent sends, and records. */
export interface Telling {
  /** The first message, with an instructions update before it if needed. */
  text: string;
  /** For the agent's own channel (see `HarnessStart.instructions`). */
  instructions: string | undefined;
  /** What the run was told now, to store; null when unknown (a run from before). */
  told: Told | null;
  /** Notes for the run's stream. */
  notes: string[];
}

/** One start or resume of a run's agent. */
interface Start {
  row: RunRow;
  text: string;
  /** The session it resumes; undefined for a new one. */
  resume: string | undefined;
  harness: Harness;
  cwd: string;
}

/** What a new session, or an agent that takes them anew, is told. */
function anew(
  { text, resume }: Start,
  current: RunInstructions | undefined,
  changed: boolean,
  told: Told,
): Telling {
  const notes: string[] = [];
  if (resume !== undefined && changed)
    notes.push(current ? CHANGED_TEXT : REMOVED_SINCE_TEXT);
  if (current?.cut && (resume === undefined || changed)) notes.push(CUT_TEXT);
  return { text, instructions: current?.text, told, notes };
}

/** The instructions a start records; none when they won't fit its message. */
function fits(
  { text, harness }: Start,
  current: RunInstructions | undefined,
): ToldInstructions | null {
  if (!current) return null;
  const max = harness.maxStartChars;
  // The harness starts without them then, and says so.
  if (max !== undefined && withInstructions(text, current.text).length > max)
    return null;
  return current.told;
}

/**
 * What run `row` tells its agent as it starts (`resume` undefined) or
 * resumes in `cwd`. A new session gets the project's instructions as they
 * are; a resumed one through `harness`'s own channel when it takes them
 * anew, or else, when they changed since it last got them, as an update
 * before the message.
 */
export function tell(
  start: Start,
  instructionsOf: InstructionsOf,
  now: Date,
): Telling {
  const { row, text } = start;
  const current =
    row.projectId === null ? undefined : instructionsOf(row.projectId);
  const before = readTold(row.told);
  const told = (instructions: ToldInstructions | null): Told => ({
    at: now.toISOString(),
    instructions,
    memory: null,
    files: agentFiles(row.harness, start.cwd),
  });
  const changed =
    before !== null &&
    (before.instructions?.digest ?? null) !== (current?.told.digest ?? null);
  if (start.resume === undefined || start.harness.freshInstructions)
    return anew(start, current, changed, told(fits(start, current)));
  if (!changed)
    return { text, instructions: undefined, told: before, notes: [] };
  const update = instructionsUpdate(current);
  return {
    text: withInstructions(text, update.text),
    instructions: undefined,
    told: told(update.told),
    notes: [CHANGED_TEXT, ...(current?.cut ? [CUT_TEXT] : [])],
  };
}
