import type {
  Told,
  ToldInstructions,
  ToldSharedFolder,
} from '@ariadne/contracts';
import { agentFiles } from '../../project-context/agent-files.ts';
import type { MemoriesPrompt } from '../../project-context/memory.ts';
import { withInstructions, type Harness } from '../harness/harness.ts';
import { readTold } from '../../project-context/told-json.ts';
import type { RunRow } from '../records/records.ts';
import {
  CUT_TEXT,
  type InstructionsOf,
  type MemoriesOf,
  type RunInstructions,
  sharedChangeText,
  sharedFolderText,
  sharedMissingText,
  type SharedOf,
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
  /**
   * The project's shared folder for the agent to read and write beside
   * its own (see `HarnessStart.sharedFolder`); undefined when it has none
   * there, or the run is in the cloud.
   */
  sharedFolder: string | undefined;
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

/**
 * What a run is told of its project: its instructions, both Memory pages
 * and its shared folder's words, when sent.
 */
interface Context {
  instructions: RunInstructions | undefined;
  memories: MemoriesPrompt;
  shared: string | undefined;
}

/** The context as one block for the agent's own channel, or undefined for none. */
function contextText({
  instructions,
  memories,
  shared,
}: Context): string | undefined {
  const parts = [
    instructions?.text,
    memories.personal?.text,
    memories.project?.text,
    shared,
  ].filter((part): part is string => part !== undefined);
  return parts.length > 0 ? parts.join('\n\n') : undefined;
}

/** What a new session, or an agent that takes them anew, is told. */
function anew(
  { text, resume }: Start,
  context: Context,
  changed: boolean,
  told: Told,
): Telling {
  const current = context.instructions;
  const notes: string[] = [];
  if (resume !== undefined && changed)
    notes.push(current ? CHANGED_TEXT : REMOVED_SINCE_TEXT);
  if (current?.cut && (resume === undefined || changed)) notes.push(CUT_TEXT);
  return {
    text,
    instructions: contextText(context),
    told,
    notes,
    sharedFolder: undefined,
  };
}

/**
 * Whether the context fits the harness's first message, which starts
 * without it past its size (and says so).
 */
function fits({ text, harness }: Start, context: Context): boolean {
  const max = harness.maxStartChars;
  return (
    max === undefined ||
    withInstructions(text, contextText(context)).length <= max
  );
}

/** What run sources: each project's instructions, Memory pages and shared folder. */
export interface RunSources {
  instructionsOf: InstructionsOf;
  memoriesOf: MemoriesOf;
  sharedOf: SharedOf;
}

/** What run `row` gets of its project's shared folder, if it has one. */
function sharedFor(
  row: RunRow,
  sharedOf: SharedOf,
): ToldSharedFolder | undefined {
  const shared = sharedOf(row.projectId);
  if (!shared) return undefined;
  const { path } = shared;
  if (row.where === 'cloud') return { path, state: 'cloud' };
  return { path, state: shared.present ? 'sent' : 'missing' };
}

/**
 * The run's shared folder in what it gets and says: the folder to give
 * the agent, and a note when the folder is gone and the run did not
 * already say so.
 */
function withShared(
  telling: Telling,
  shared: ToldSharedFolder | undefined,
  before: Told | null,
): Telling {
  const missing =
    shared?.state === 'missing' && before?.sharedFolder?.state !== 'missing';
  return {
    ...telling,
    notes: missing
      ? [...telling.notes, sharedMissingText(shared.path)]
      : telling.notes,
    sharedFolder: shared?.state === 'sent' ? shared.path : undefined,
  };
}

/**
 * What run `row` tells its agent as it starts (`resume` undefined) or
 * resumes in `cwd`. A new session gets the project's instructions and both
 * Memory pages as they are; a resumed one through `harness`'s own channel
 * when it takes them anew, or else, when the instructions changed since it
 * last got them, the new instructions as an update before the message.
 */
export function tell(start: Start, sources: RunSources, now: Date): Telling {
  const { row } = start;
  const before = readTold(row.told);
  const shared = sharedFor(row, sources.sharedOf);
  return withShared(
    told(start, sources, { before, shared, now }),
    shared,
    before,
  );
}

/** `tell` before the shared folder's note and folder are added. */
function told(
  start: Start,
  sources: RunSources,
  {
    before,
    shared,
    now,
  }: {
    before: Told | null;
    shared: ToldSharedFolder | undefined;
    now: Date;
  },
): Telling {
  const { row, text } = start;
  const current =
    row.projectId === null ? undefined : sources.instructionsOf(row.projectId);
  const changed =
    before !== null &&
    (before.instructions?.digest ?? null) !== (current?.told.digest ?? null);
  if (start.resume === undefined || start.harness.freshInstructions)
    return startAnew(start, sources, { current, changed, now, shared });
  if (before === null)
    return {
      text,
      instructions: undefined,
      told: null,
      notes: [],
      sharedFolder: undefined,
    };
  return resumed(start, { before, current, changed, shared, now });
}

/** The shared folder the agent can use, from what it was or will be told. */
const usable = (shared: ToldSharedFolder | null | undefined) =>
  shared?.state === 'sent' ? shared.path : undefined;

/**
 * A resumed session that keeps what it was told: the instructions and the
 * shared folder as an update before the message, each only if it changed.
 */
function resumed(
  { row, text, cwd }: Start,
  {
    before,
    current,
    changed,
    shared,
    now,
  }: {
    before: Told;
    current: RunInstructions | undefined;
    changed: boolean;
    shared: ToldSharedFolder | undefined;
    now: Date;
  },
): Telling {
  const sharedChanged = usable(shared) !== usable(before.sharedFolder);
  const update = changed ? instructionsUpdate(current) : undefined;
  const updates = [
    update?.text,
    sharedChanged ? sharedChangeText(usable(shared), cwd) : undefined,
  ].filter((part): part is string => part !== undefined);
  return {
    text:
      updates.length > 0 ? withInstructions(text, updates.join('\n\n')) : text,
    instructions: undefined,
    told: {
      ...before,
      ...(updates.length > 0 && { at: now.toISOString() }),
      ...(update && {
        instructions: update.told,
        files: agentFiles(row.harness, cwd),
      }),
      sharedFolder: shared ?? null,
    },
    notes: update ? [CHANGED_TEXT, ...(current?.cut ? [CUT_TEXT] : [])] : [],
    sharedFolder: undefined,
  };
}

/**
 * A new session, or one that takes the context anew: the instructions and
 * both Memory pages, sent whole either way. A harness that can't fit them
 * starts without them and says so, so nothing is recorded as told then.
 */
function startAnew(
  start: Start,
  { memoriesOf }: RunSources,
  {
    current,
    changed,
    now,
    shared,
  }: {
    current: RunInstructions | undefined;
    changed: boolean;
    now: Date;
    shared: ToldSharedFolder | undefined;
  },
): Telling {
  const context = {
    instructions: current,
    memories: memoriesOf(start.row.projectId),
    shared:
      shared?.state === 'sent'
        ? sharedFolderText(shared.path, start.cwd)
        : undefined,
  };
  const sent = fits(start, context);
  const { personal, project } = context.memories;
  return anew(start, context, changed, {
    at: now.toISOString(),
    instructions: sent ? (current?.told ?? null) : null,
    memory: sent ? (personal?.told ?? null) : null,
    projectMemory: sent ? (project?.told ?? null) : null,
    files: agentFiles(start.row.harness, start.cwd),
    // A folder it could not be told of is still shown, with why.
    sharedFolder: shared && (shared.state !== 'sent' || sent) ? shared : null,
  });
}
