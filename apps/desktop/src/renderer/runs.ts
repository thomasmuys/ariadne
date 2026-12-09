import {
  isRunLive,
  MAX_RUN_PROMPT_CHARS,
  type AgentRun,
  type RunEvent,
  type RunFile,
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

/** One line of a diff, by what it does. */
export interface DiffLine {
  kind: 'add' | 'remove' | 'hunk' | 'meta' | 'context';
  text: string;
}

/** One file's part of a unified diff. */
export interface DiffPart {
  path: string;
  lines: DiffLine[];
}

/**
 * Splits a unified diff (`git diff`) by file. The path comes from the
 * `diff --git a/… b/…` line, from its `b/` side.
 */
export function splitDiff(diff: string): DiffPart[] {
  const parts: DiffPart[] = [];
  let part: DiffPart | undefined;
  let inHunk = false;
  for (const text of diff.split('\n')) {
    if (text.startsWith('diff --git ')) {
      // Diffs come without renames, so both sides name the same path:
      // `diff --git a/<path> b/<path>`, whatever spaces the path holds.
      const both = text.slice('diff --git a/'.length);
      const length = (both.length - ' b/'.length) / 2;
      const path =
        Number.isInteger(length) && both.slice(length, length + 3) === ' b/'
          ? both.slice(0, length)
          : both.slice(both.lastIndexOf(' b/') + 3);
      part = { path, lines: [] };
      parts.push(part);
      inHunk = false;
      continue;
    }
    if (!part) continue;
    if (text.startsWith('@@')) {
      inHunk = true;
      part.lines.push({ kind: 'hunk', text });
    } else if (!inHunk) {
      part.lines.push({ kind: 'meta', text });
    } else if (text.startsWith('+')) {
      part.lines.push({ kind: 'add', text });
    } else if (text.startsWith('-')) {
      part.lines.push({ kind: 'remove', text });
    } else if (text !== '' || part.lines.length > 0) {
      part.lines.push({ kind: 'context', text });
    }
  }
  // The diff's own last newline leaves an empty line behind.
  for (const each of parts)
    while (
      each.lines.length > 0 &&
      each.lines.at(-1)!.kind === 'context' &&
      each.lines.at(-1)!.text === ''
    )
      each.lines.pop();
  return parts;
}

/** What each permission mode lets Claude Code do without asking. */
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

/**
 * Where events stand for a run the view shows. Event ids increase within a
 * run but are shared by all runs, so they skip numbers: a run's events are
 * the ones after the last taken, in id order.
 */
export class RunEvents {
  #last = 0;
  readonly #files = new Map<string, RunFile>();

  /** The id of the last event taken; a catch-up asks for events after it. */
  get last(): number {
    return this.#last;
  }

  /** Files the run touched, by path. */
  get files(): RunFile[] {
    return [...this.#files.values()].sort((a, b) =>
      a.path.localeCompare(b.path),
    );
  }

  /** Takes the events after the last one taken, and returns them in order. */
  take(events: readonly RunEvent[]): RunEvent[] {
    const added = [...events]
      .sort((a, b) => a.id - b.id)
      .filter((event) => event.id > this.#last);
    if (added.length > 0) this.#last = added.at(-1)!.id;
    return added;
  }

  /** Adds files, keeping the latest change to each. */
  takeFiles(files: readonly RunFile[]): boolean {
    let changed = false;
    for (const file of files) {
      const known = this.#files.get(file.path);
      if (known && known.at >= file.at && known.change === file.change)
        continue;
      // A file once written stays written, as the host records it.
      const change =
        known?.change === 'written' && file.change === 'edited'
          ? 'written'
          : file.change;
      this.#files.set(file.path, { ...file, change });
      changed = true;
    }
    return changed;
  }
}

/**
 * Runs known to the view, by id. A fetched list and pushed changes can land
 * in any order: the copy updated last wins, so an older list never undoes a
 * newer change.
 */
export class RunList {
  readonly #byId = new Map<string, AgentRun>();

  /** Takes a run if it is newer than the copy held. True when it changed. */
  put(run: AgentRun): boolean {
    const known = this.#byId.get(run.id);
    if (known && known.updatedAt > run.updatedAt) return false;
    if (known && JSON.stringify(known) === JSON.stringify(run)) return false;
    this.#byId.set(run.id, run);
    return true;
  }

  get(id: string): AgentRun | undefined {
    return this.#byId.get(id);
  }

  /** The runs of one project, or of all, newest first. */
  shown(projectId: string | undefined): AgentRun[] {
    return [...this.#byId.values()]
      .filter((run) => projectId === undefined || run.projectId === projectId)
      .sort(
        (a, b) =>
          b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id),
      );
  }
}

/** When a run started, as a short date or time. */
export function runTime(iso: string, now = new Date()): string {
  const date = new Date(iso);
  return date.toDateString() === now.toDateString()
    ? date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
    : date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

/**
 * The prompt a run started from a task begins with: the task's key and
 * title, then its description as Markdown, cut to the longest prompt.
 */
export function taskPrompt(
  task: { key: string; title: string },
  description = '',
): string {
  const head = `Work on task ${task.key}: ${task.title.trim() || 'Untitled'}`;
  const body = description.trim();
  return (body ? `${head}\n\n${body}` : head).slice(0, MAX_RUN_PROMPT_CHARS);
}
