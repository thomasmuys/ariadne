import {
  isRunLive,
  RUN_HARNESSES,
  type AgentRun,
  type RunPermissionMode,
  type RunStatus,
} from '@ariadne/contracts';
import { nameOf } from '../../connection-names.ts';

/** Words for a run's status, as the list and the run's header show it. */
export const RUN_STATUS_LABEL: Record<RunStatus, string> = {
  queued: 'Queued',
  running: 'Working',
  waiting: 'Needs your answer',
  done: 'Done',
  failed: 'Failed',
  stopped: 'Stopped',
  interrupted: 'Interrupted',
  cloud: 'Working in the cloud',
};

/**
 * The badge a run shows: its status, or where its work stands once a queued
 * run has stopped working.
 */
export function runBadge(run: AgentRun): { text: string; className: string } {
  // A cloud run sent back to its session says so, though earlier work waits.
  if (
    run.review !== null &&
    run.status !== 'queued' &&
    run.status !== 'cloud' &&
    !isRunLive(run.status)
  )
    return {
      text: {
        pending: 'To review',
        accepted: 'Accepted',
        discarded: 'Discarded',
      }[run.review],
      className: `run-badge review-${run.review}`,
    };
  return {
    text: RUN_STATUS_LABEL[run.status],
    className: `run-badge status-${run.status}`,
  };
}

/** The agent, folder, branch and cloud a run works with, as its header shows them. */
export function whereLine(
  run: Pick<AgentRun, 'connection' | 'model' | 'folder' | 'branch' | 'where'>,
): string {
  return [
    agentLabel(run),
    run.folder,
    ...(run.branch ? [`branch ${run.branch}`] : []),
    ...(run.where === 'cloud' ? ['in the cloud'] : []),
  ].join(' · ');
}

/** Who speaks for a run in its timeline and requests: Claude, Codex. */
export function speakerOf(run: Pick<AgentRun, 'harness'> | undefined): string {
  return RUN_HARNESSES[run?.harness ?? 'claude'].speaker;
}

/** The agent a run uses, with its model when one was picked. */
export function agentLabel(
  run: Pick<AgentRun, 'connection' | 'model'>,
): string {
  const name = nameOf(run.connection);
  return run.model ? `${name} (${run.model})` : name;
}

/**
 * Who a run works as, with the account it signs in to where the last
 * connection check said: `Works as Work · Claude Code · ada@work.example`.
 * Undefined for a run that has not started yet.
 */
export function identityLine(
  run: Pick<AgentRun, 'identity' | 'connection'>,
  account: string | null | undefined,
): string | undefined {
  if (!run.identity) return undefined;
  return [
    `Works as ${run.identity.name}`,
    nameOf(run.connection),
    ...(account ? [account] : []),
  ].join(' · ');
}

/**
 * Who a run's Git work is done as, where its identity says:
 * `Commits as Ada <ada@work.example> · GitHub ada-work`. Undefined where
 * the computer's own Git and GitHub are used.
 */
export function gitLine(run: Pick<AgentRun, 'git'>): string | undefined {
  if (!run.git) return undefined;
  const parts = [
    ...(run.git.author ? [`Commits as ${run.git.author}`] : []),
    ...(run.git.github ? [`GitHub ${run.git.github}`] : []),
  ];
  return parts.length > 0 ? parts.join(' · ') : undefined;
}

/**
 * Whether a failed run stopped because its tool is signed out (or signed
 * in the wrong way), which signing in fixes. Every harness says so in
 * words that name signing in.
 */
export function needsSignIn(run: Pick<AgentRun, 'status' | 'error'>): boolean {
  return run.status === 'failed' && /\bsign(ed)? ?in\b/i.test(run.error ?? '');
}

/** What each permission mode lets the agent do without asking. */
export const PERMISSION_MODE_LABEL: Record<RunPermissionMode, string> = {
  ask: 'Ask before any change',
  acceptEdits: 'Edit files, ask before commands',
  plan: 'Only read and plan',
};

/** Longest one-line summary of a tool call. */
const MAX_SUMMARY_CHARS = 160;

/** The input field that says most about a call to each tool. */
const SUMMARY_FIELD: Record<string, string> = {
  Bash: 'command',
  Shell: 'command',
  ApplyPatch: 'files',
  Read: 'file_path',
  Write: 'file_path',
  Edit: 'file_path',
  MultiEdit: 'file_path',
  NotebookEdit: 'notebook_path',
  Grep: 'pattern',
  Glob: 'pattern',
  WebFetch: 'url',
  WebSearch: 'query',
  Task: 'description',
  TodoWrite: '',
};

function oneLine(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > MAX_SUMMARY_CHARS
    ? `${line.slice(0, MAX_SUMMARY_CHARS)}…`
    : line;
}

/**
 * A short line for a tool call: the command, file or pattern it works on.
 * `input` is JSON the host may have cut short, so it may not parse.
 */
export function toolSummary(name: string, input: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(input);
  } catch {
    return oneLine(input);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
    return oneLine(input);
  const fields = parsed as Record<string, unknown>;
  const field = SUMMARY_FIELD[name];
  if (field === '') return '';
  const value =
    field !== undefined && typeof fields[field] === 'string'
      ? fields[field]
      : Object.values(fields).find((v) => typeof v === 'string');
  return typeof value === 'string' ? oneLine(value) : '';
}

/** The tool's input laid out for reading, or as it came when it won't parse. */
export function prettyInput(input: string): string {
  try {
    return JSON.stringify(JSON.parse(input), null, 2);
  } catch {
    return input;
  }
}
