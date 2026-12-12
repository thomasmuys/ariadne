/**
 * How a tool call an agent makes reads: a short line and its input laid
 * out, for a run's timeline, its permission requests and Needs you.
 */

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
