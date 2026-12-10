import type { NewEvent, NewFile } from '../records/records.ts';
import { cap, json, MAX_TEXT_CHARS, MAX_TOOL_CHARS } from '../records/text.ts';
import { runFile } from './run-file.ts';

// What a run keeps of Codex's thread items: tool calls when they start,
// their results and Codex's messages when they complete. Items come from
// another program, so every field is checked before it is used.

/** A thread item as Codex sends it; only `type` and `id` are certain. */
type Item = Record<string, unknown> & { type: string; id: string };

/** The tool names a Codex run's events use. */
export const CODEX_TOOLS = {
  command: 'Shell',
  patch: 'ApplyPatch',
  search: 'WebSearch',
} as const;

const text = (value: unknown): string =>
  typeof value === 'string' ? value : '';

/** A Codex item, or undefined when it has no type and id. */
export function asItem(value: unknown): Item | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const { type, id } = value as Record<string, unknown>;
  return typeof type === 'string' && typeof id === 'string'
    ? (value as Item)
    : undefined;
}

interface Change {
  path: string;
  kind: 'add' | 'delete' | 'update';
  movedTo: string | undefined;
  diff: string;
}

/** The file changes of a `fileChange` item. */
function changes(item: Item): Change[] {
  const list = Array.isArray(item['changes']) ? item['changes'] : [];
  return list.flatMap((entry: unknown) => {
    if (typeof entry !== 'object' || entry === null) return [];
    const { path, kind, diff } = entry as Record<string, unknown>;
    if (typeof path !== 'string') return [];
    const type =
      typeof kind === 'object' && kind !== null
        ? (kind as Record<string, unknown>)['type']
        : undefined;
    const moved =
      typeof kind === 'object' && kind !== null
        ? (kind as Record<string, unknown>)['move_path']
        : undefined;
    return [
      {
        path,
        kind: type === 'add' || type === 'delete' ? type : 'update',
        movedTo: typeof moved === 'string' ? moved : undefined,
        diff: text(diff),
      },
    ];
  });
}

/**
 * The tool and input a run shows for a tool item, and asks the user about.
 * Undefined for items that are no tool call.
 */
export function toolCall(
  item: Item,
  folder: string,
): { tool: string; input: Record<string, unknown> } | undefined {
  switch (item.type) {
    case 'commandExecution':
      return {
        tool: CODEX_TOOLS.command,
        input: { command: text(item['command']), cwd: text(item['cwd']) },
      };
    case 'fileChange': {
      const list = changes(item);
      return {
        tool: CODEX_TOOLS.patch,
        input: {
          files: list
            .map((change) => runFile(folder, change.path, 'edited')?.path)
            .join(', '),
          diff: cap(
            list.map((change) => change.diff).join('\n'),
            MAX_TOOL_CHARS,
          ),
        },
      };
    }
    case 'mcpToolCall':
      return {
        tool: `mcp__${text(item['server'])}__${text(item['tool'])}`,
        input: { arguments: item['arguments'] },
      };
    case 'webSearch':
      return {
        tool: CODEX_TOOLS.search,
        input: { query: text(item['query']) },
      };
    default:
      return undefined;
  }
}

/** Events for an item Codex started: the tool call, if it is one. */
export function startedEvents(item: Item, folder: string): NewEvent[] {
  const call = toolCall(item, folder);
  if (!call) return [];
  return [
    {
      kind: 'tool',
      toolUseId: item.id,
      name: call.tool,
      input: json(call.input, MAX_TOOL_CHARS),
    },
  ];
}

/** Events and changed files for an item Codex completed. */
export function completedEvents(
  item: Item,
  folder: string,
): { events: NewEvent[]; files: NewFile[] } {
  switch (item.type) {
    case 'agentMessage': {
      const said = text(item['text']);
      return {
        events: said.trim()
          ? [{ kind: 'text', text: cap(said, MAX_TEXT_CHARS) }]
          : [],
        files: [],
      };
    }
    case 'commandExecution': {
      const status = text(item['status']);
      const exitCode = item['exitCode'];
      const output =
        status === 'declined'
          ? 'Declined.'
          : text(item['aggregatedOutput']) ||
            (typeof exitCode === 'number' ? `Exit code ${exitCode}.` : '');
      return {
        events: [
          result(
            item,
            output,
            status !== 'completed' ||
              (typeof exitCode === 'number' && exitCode !== 0),
          ),
        ],
        files: [],
      };
    }
    case 'fileChange':
      return patchEvents(item, folder);
    case 'mcpToolCall': {
      const error = item['error'];
      const failed = typeof error === 'object' && error !== null;
      return {
        events: [
          result(
            item,
            failed
              ? text((error as Record<string, unknown>)['message'])
              : json(item['result'], MAX_TOOL_CHARS),
            failed || text(item['status']) === 'failed',
          ),
        ],
        files: [],
      };
    }
    case 'webSearch':
      return { events: [result(item, 'Searched.', false)], files: [] };
    default:
      return { events: [], files: [] };
  }
}

function patchEvents(
  item: Item,
  folder: string,
): { events: NewEvent[]; files: NewFile[] } {
  const status = text(item['status']);
  const applied = status === 'completed';
  const files = applied
    ? changes(item).flatMap((change) => {
        const file = runFile(
          folder,
          change.movedTo ?? change.path,
          change.kind === 'add' ? 'written' : 'edited',
        );
        return file ? [file] : [];
      })
    : [];
  const words: Record<string, string> = {
    completed: 'Applied.',
    declined: 'Declined.',
    failed: 'Could not apply the changes.',
  };
  return {
    events: [result(item, words[status] ?? status, !applied)],
    files,
  };
}

function result(item: Item, output: string, isError: boolean): NewEvent {
  return {
    kind: 'toolResult',
    toolUseId: item.id,
    text: cap(output, MAX_TOOL_CHARS),
    isError,
  };
}
