import {
  MAX_INSTRUCTIONS_BYTES,
  type ToldInstructions,
} from '@ariadne/contracts';
import type { MemoriesPrompt } from '../../project-context/memory.ts';
import type { RunSharedFolder } from '../../project-context/shared-folder.ts';
import type { HarnessProcess, HarnessSink } from '../harness/harness.ts';

/*
 * What a run's session says when it can't start or starts with less than
 * asked, and the small helpers it waits with.
 */

/** Waits for `promise`, but no longer than `ms`. */
export async function within(
  promise: Promise<unknown>,
  ms: number,
): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([
    promise.then(
      () => {},
      () => {},
    ),
    new Promise((resolve) => {
      timer = setTimeout(resolve, ms);
    }),
  ]);
  clearTimeout(timer);
}

export const CUT_TEXT = `The project’s instructions are longer than ${MAX_INSTRUCTIONS_BYTES / 1024} KB, so the agent got only their start. Shorten the Instructions page to send all of it.`;

/** A project's instructions as a run gets them. */
export interface RunInstructions {
  text: string;
  /** Only their start fit. */
  cut: boolean;
  /** What the run is told, for What it was told. */
  told: ToldInstructions;
}

/** Project `projectId`'s instructions for its runs, if it has any. */
export type InstructionsOf = (projectId: string) => RunInstructions | undefined;

/**
 * Both Memory pages for a run in project `projectId` (null: outside one):
 * see `ProjectMemoryStore.forPrompt`.
 */
export type MemoriesOf = (projectId: string | null) => MemoriesPrompt;

/** No Memory pages: what runs get in a workspace that keeps none. */
export const NO_MEMORIES: MemoriesOf = () => ({
  personal: undefined,
  project: undefined,
});

/**
 * Project `projectId`'s shared folder for a run (null: outside one), see
 * `SharedFolders.forRun`.
 */
export type SharedOf = (
  projectId: string | null,
) => RunSharedFolder | undefined;

/** What a run's stream says when its project's shared folder is gone. */
export const sharedMissingText = (path: string): string =>
  `The project’s shared folder ${path} is not there, so the agent started without it. Make it again or find it in Settings › Projects.`;

/**
 * What a run's agent is told of its project's shared folder, with the
 * same words whichever agent it is.
 */
export function sharedFolderText(path: string, cwd: string): string {
  const where =
    path === cwd
      ? 'It is the folder you work in.'
      : 'You can read and write it as well as the folder you work in.';
  return `## Shared files\n\nThis project has a shared folder at \`${path}\` that the user and every agent working in the project can read and write. ${where} Look there for files the user or other agents left for this work, and save files meant for them there: reports, screenshots, exports and hand-offs. Do not delete files you did not make there unless asked.`;
}

export const REMOVED_CONNECTION_TEXT =
  'The connection this run signs in with was removed in Settings › AI. Pick another one for its identity in Settings › Identities, then start a new run.';

/**
 * A signed-out tool, in words that name who the run works as once the user
 * has more than one identity (`named`). An added connection signs in from
 * its own folder, so the tool's own command would sign in the wrong
 * account: Settings shows the right one. With one identity the tool's own
 * words stay, so nothing changes for a user who added none.
 */
export function signedOutText(
  error: string,
  row: { identityName: string | null; connection: string | null },
  tool: string,
  named: boolean,
): string {
  const who = row.identityName;
  if (!who || !/\bnot signed in\b/i.test(error)) return error;
  if (row.connection !== null)
    return `${who} is not signed in to ${tool} on this connection. Choose Sign in… to sign it in from Settings, then reply to try again.`;
  return named ? `Working as ${who}: ${error}` : error;
}

/** A run that cannot start: it fails with `text` and has nothing to stop. */
export function refused(sink: HarnessSink, text: string): HarnessProcess {
  sink.fail(text);
  return {
    send: () => false,
    end: () => {},
    abort: () => {},
    done: Promise.resolve(),
  };
}

/**
 * What a resumed run's agent is told when its project's shared folder
 * changed since it last heard: the new one, or that it has none now.
 */
export function sharedChangeText(
  path: string | undefined,
  cwd: string,
): string {
  if (path === undefined)
    return 'The user changed this project’s shared folder in Ariadne: you have none now. Do not use the shared folder you were told of earlier.';
  return `The user changed this project’s shared folder in Ariadne. From now on, use this one in place of any you were told of earlier.\n\n${sharedFolderText(path, cwd)}`;
}
