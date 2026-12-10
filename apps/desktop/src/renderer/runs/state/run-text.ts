import {
  isRunLive,
  RUN_HARNESSES,
  type AgentRun,
  type RunPermissionMode,
  type RunStatus,
} from '@ariadne/contracts';

/** Words for a run's status, as the list and the run's header show it. */
export const RUN_STATUS_LABEL: Record<RunStatus, string> = {
  queued: 'Queued',
  running: 'Working',
  waiting: 'Needs your answer',
  done: 'Done',
  failed: 'Failed',
  stopped: 'Stopped',
  interrupted: 'Interrupted',
};

/**
 * The badge a run shows: its status, or where its work stands once a queued
 * run has stopped working.
 */
export function runBadge(run: AgentRun): { text: string; className: string } {
  if (run.review !== null && run.status !== 'queued' && !isRunLive(run.status))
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

/** Whether a run's work waits for the user's review. */
export function toReview(run: AgentRun): boolean {
  return (
    run.review === 'pending' &&
    run.status !== 'queued' &&
    !isRunLive(run.status)
  );
}

/** Who speaks for a run in its timeline and requests: Claude, Codex. */
export function speakerOf(run: Pick<AgentRun, 'harness'> | undefined): string {
  return RUN_HARNESSES[run?.harness ?? 'claude'].speaker;
}

/** The agent a run uses, with its model when one was picked. */
export function agentLabel(run: Pick<AgentRun, 'harness' | 'model'>): string {
  const { name } = RUN_HARNESSES[run.harness];
  return run.model ? `${name} (${run.model})` : name;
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
