import { isAbsolute } from 'node:path';
import type { NewEvent, NewFile } from '../records/records.ts';
import { cap, json, MAX_TOOL_CHARS } from '../records/text.ts';
import { runFile } from './run-file.ts';

// What a run keeps of an ACP agent's tool calls: the call when it starts,
// its result when it completes, and the files it changed. Tool calls come
// from another program, so every field is checked before it is used.

/** A tool call as far as the run has heard of it. */
export interface AcpCall {
  id: string;
  title: string;
  /** ACP's tool kind, such as `edit` or `execute`. */
  kind: string;
  status: string;
  rawInput: unknown;
  rawOutput: unknown;
  /** The files it works on, as the agent wrote them. */
  locations: string[];
  /** What it shows: text, diffs and terminals. */
  content: unknown[];
}

/** The tool names a run shows for each ACP kind. */
export const ACP_TOOLS: Record<string, string> = {
  execute: 'Shell',
  edit: 'Edit',
  delete: 'Delete',
  move: 'Move',
  read: 'Read',
  search: 'Search',
  fetch: 'WebFetch',
  think: 'Think',
  switch_mode: 'SwitchMode',
  other: 'Tool',
};

/** Kinds that only read, which a run in plan mode may do. */
export const READ_KINDS: ReadonlySet<string> = new Set([
  'read',
  'search',
  'fetch',
  'think',
]);

/** Most locations and content items kept per call. */
const MAX_PARTS = 50;

const text = (value: unknown): string =>
  typeof value === 'string' ? value : '';

function fields(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/**
 * A tool call with an update applied: a `tool_call`, a `tool_call_update`
 * or the `toolCall` of a permission request. Undefined when the update
 * names no call.
 */
export function mergeCall(
  previous: AcpCall | undefined,
  update: unknown,
): AcpCall | undefined {
  const data = fields(update);
  const id = data['toolCallId'];
  if (typeof id !== 'string' || !id) return previous;
  const call: AcpCall = previous ?? {
    id,
    title: '',
    kind: 'other',
    status: 'pending',
    rawInput: undefined,
    rawOutput: undefined,
    locations: [],
    content: [],
  };
  const next = { ...call };
  if (typeof data['title'] === 'string') next.title = data['title'];
  if (typeof data['kind'] === 'string') next.kind = data['kind'];
  if (typeof data['status'] === 'string') next.status = data['status'];
  if ('rawInput' in data) next.rawInput = data['rawInput'];
  if ('rawOutput' in data) next.rawOutput = data['rawOutput'];
  if (Array.isArray(data['locations']))
    next.locations = data['locations']
      .slice(0, MAX_PARTS)
      .map((location) => text(fields(location)['path']))
      .filter(Boolean);
  if (Array.isArray(data['content']))
    next.content = data['content'].slice(0, MAX_PARTS);
  return next;
}

/** The diffs a call shows: which file, and whether it is new. */
function diffs(
  call: AcpCall,
): { path: string; isNew: boolean; newText: string }[] {
  return call.content.flatMap((item) => {
    const data = fields(item);
    if (data['type'] !== 'diff' || typeof data['path'] !== 'string') return [];
    return [
      {
        path: data['path'],
        isNew: typeof data['oldText'] !== 'string',
        newText: text(data['newText']),
      },
    ];
  });
}

/** The tool name a run shows for a call. */
export function toolName(call: AcpCall): string {
  return ACP_TOOLS[call.kind] ?? 'Tool';
}

/** A call's title, as a field to show beside its main one. */
const titled = (call: AcpCall) => (call.title ? { title: call.title } : {});

/** The input for a call on a file: which file, and its new text. */
function fileInput(call: AcpCall, folder: string): Record<string, unknown> {
  const changes = diffs(call);
  const path = call.locations[0] ?? changes[0]?.path;
  const filePath = path ? runFile(folder, path, 'edited')?.path : undefined;
  const diff = changes.map((change) => change.newText).join('\n');
  return {
    ...(filePath ? { file_path: filePath } : {}),
    title: call.title,
    ...(diff ? { new_text: cap(diff, MAX_TOOL_CHARS) } : {}),
  };
}

/** The input a run shows for a call, and asks the user about. */
export function callInput(
  call: AcpCall,
  folder: string,
): Record<string, unknown> {
  const raw = fields(call.rawInput);
  switch (call.kind) {
    case 'execute':
      return { command: text(raw['command']) || call.title, ...titled(call) };
    case 'edit':
    case 'read':
    case 'delete':
    case 'move':
      return fileInput(call, folder);
    case 'fetch':
      return { url: text(raw['url']) || call.title, ...titled(call) };
    default:
      return {
        title: call.title,
        ...(call.rawInput === undefined ? {} : { input: call.rawInput }),
      };
  }
}

/** The event for a call the agent started. */
export function toolEvent(call: AcpCall, folder: string): NewEvent {
  return {
    kind: 'tool',
    toolUseId: call.id,
    name: toolName(call),
    input: json(callInput(call, folder), MAX_TOOL_CHARS),
  };
}

/** Whether a call has ended, well or not. */
export function isCallOver(call: AcpCall): boolean {
  return call.status === 'completed' || call.status === 'failed';
}

/** What a call's content says, as text. */
function contentText(call: AcpCall, folder: string): string {
  const parts: string[] = [];
  for (const item of call.content) {
    const data = fields(item);
    if (data['type'] === 'content') {
      const block = fields(data['content']);
      if (block['type'] === 'text') parts.push(text(block['text']));
    } else if (data['type'] === 'diff') {
      const file = runFile(folder, data['path'], 'edited');
      if (file) parts.push(`Changed ${file.path}`);
    }
  }
  return parts.join('\n').trim();
}

/** The result event and changed files for a call that ended. */
export function resultOf(
  call: AcpCall,
  folder: string,
): { events: NewEvent[]; files: NewFile[] } {
  const failed = call.status === 'failed';
  const output =
    contentText(call, folder) ||
    (call.rawOutput === undefined
      ? ''
      : json(call.rawOutput, MAX_TOOL_CHARS)) ||
    (failed ? 'Failed.' : 'Done.');
  const changes =
    !failed && (call.kind === 'edit' || call.kind === 'move')
      ? diffs(call).flatMap(({ path, isNew }) => {
          const file = runFile(folder, path, isNew ? 'written' : 'edited');
          return file ? [file] : [];
        })
      : [];
  return {
    events: [
      {
        kind: 'toolResult',
        toolUseId: call.id,
        text: cap(output, MAX_TOOL_CHARS),
        isError: failed,
      },
    ],
    files: changes,
  };
}

/** Whether every file a call works on is inside the run's folder. */
export function staysInFolder(call: AcpCall, folder: string): boolean {
  const paths = [...call.locations, ...diffs(call).map(({ path }) => path)];
  return (
    paths.length > 0 &&
    paths.every((path) => {
      const file = runFile(folder, path, 'edited');
      return file !== undefined && !isAbsolute(file.path);
    })
  );
}
