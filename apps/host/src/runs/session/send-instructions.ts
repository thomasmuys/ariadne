import { toldKey, type AgentRun } from '@ariadne/contracts';
import { readTold } from '../../project-context/told-json.ts';
import type { RunRecords } from '../records/records.ts';
import { RunError } from '../run-error.ts';
import type { InstructionsOf } from './session-text.ts';
import type { Sessions } from './session.ts';
import { instructionsUpdate } from './told.ts';

/*
 * Send the new version and Dismiss, which a working run offers when its
 * project's instructions changed since its agent got them.
 */

export interface InstructionsSender {
  records: RunRecords;
  sessions: Sessions;
  instructionsOf: InstructionsOf;
  now: () => Date;
  /** Sends a message to a run that is not working here, showing `note`. */
  reply: (id: string, text: string, note: string) => Promise<AgentRun>;
}

export const WAITING_TEXT =
  'This run is waiting for your answer. Answer it first, then send the new version.';

export const NOT_WORKING_TEXT =
  'This run is no longer working. Its next reply takes the project’s instructions as they are now.';

/**
 * Sends run `id`'s agent its project's instructions as they are now, as a
 * message (or word that they were removed), and records that it has them.
 */
export async function sendInstructions(
  { records, sessions, instructionsOf, now, reply }: InstructionsSender,
  id: string,
): Promise<AgentRun> {
  const row = records.require(id);
  if (row.projectId === null)
    throw new RunError('This run is in no project, so it has no instructions');
  // Sending now would decline the question it waits on.
  if (row.status === 'waiting') throw new RunError(WAITING_TEXT);
  const update = instructionsUpdate(instructionsOf(row.projectId));
  const before = readTold(row.told);
  const told = JSON.stringify({
    at: now().toISOString(),
    instructions: update.told,
    memory: before?.memory ?? null,
    projectMemory: before?.projectMemory ?? null,
    files: before?.files ?? [],
  });
  if (await sessions.send(id, update.text, update.note)) {
    records.update(id, { told, toldDismissed: null });
    return records.announce(id);
  }
  // Working in the cloud: the message goes to its session. A run done
  // here gets them with its next reply instead.
  if (records.require(id).status !== 'cloud')
    throw new RunError(NOT_WORKING_TEXT);
  // Recorded first, so the resume sees nothing left to send.
  records.update(id, { told, toldDismissed: null });
  try {
    return await reply(id, update.text, update.note);
  } catch (error) {
    records.update(id, { told: row.told, toldDismissed: row.toldDismissed });
    throw error;
  }
}

/** Stops run `id` offering to send instructions that changed to `digest`. */
export function dismissInstructions(
  records: RunRecords,
  id: string,
  digest: string | null,
): AgentRun {
  records.require(id);
  records.update(id, { toldDismissed: toldKey(digest) });
  return records.announce(id);
}
