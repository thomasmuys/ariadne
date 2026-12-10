import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import type { RunFile } from '@ariadne/contracts';
import { isAbsolute, relative, resolve } from 'node:path';
import type { NewEvent, NewFile } from '../records/records.ts';
import { cap, json } from '../records/text.ts';

/**
 * What a run keeps of the messages Claude Code sends: they become events
 * and changed files, cut to sizes worth storing.
 */

/** Longest text kept from one message Claude wrote. */
const MAX_TEXT_CHARS = 50_000;
/** Longest tool input or result kept. Runs read whole files; keep a glimpse. */
export const MAX_TOOL_CHARS = 4_000;

export type InitMessage = Extract<
  SDKMessage,
  { type: 'system'; subtype: 'init' }
>;
type AssistantMessage = Extract<SDKMessage, { type: 'assistant' }>;
type ToolResultMessage = Extract<SDKMessage, { type: 'user' }>;
export type ResultMessage = Extract<SDKMessage, { type: 'result' }>;

/** Tools that change a file, and the input field that names it. */
const FILE_TOOLS: Record<string, { field: string; change: RunFile['change'] }> =
  {
    Write: { field: 'file_path', change: 'written' },
    Edit: { field: 'file_path', change: 'edited' },
    MultiEdit: { field: 'file_path', change: 'edited' },
    NotebookEdit: { field: 'notebook_path', change: 'edited' },
  };

/** Words for the user about errors Claude Code reports on its messages. */
const ERROR_TEXT: Record<string, string> = {
  authentication_failed:
    'Claude Code is not signed in. Run `claude auth login` in a terminal, then reply to try again.',
  oauth_org_not_allowed:
    'This Claude account cannot use Claude Code. Sign in with another one (`claude auth login`), then reply to try again.',
  billing_error:
    'Your Claude plan does not cover this. Check your subscription, then reply to try again.',
  rate_limit:
    'Claude usage limit reached. Reply later to continue where it stopped.',
  overloaded: 'Claude is overloaded right now. Reply to try again.',
  model_not_found: 'Claude Code does not know this model.',
};

/** What Claude wrote and which tools it called, and any error on it. */
export function assistantEvents(
  message: AssistantMessage,
  folder: string,
): { events: NewEvent[]; files: NewFile[]; error: string | undefined } {
  const events: NewEvent[] = [];
  const files: NewFile[] = [];
  for (const block of message.message.content) {
    if (block.type === 'text' && block.text.trim()) {
      events.push({ kind: 'text', text: cap(block.text, MAX_TEXT_CHARS) });
    } else if (block.type === 'tool_use') {
      events.push({
        kind: 'tool',
        toolUseId: block.id,
        name: block.name,
        input: json(block.input, MAX_TOOL_CHARS),
      });
      const file = fileOf(folder, block.name, block.input);
      if (file) files.push(file);
    }
  }
  const error = message.error
    ? (ERROR_TEXT[message.error] ?? `Claude Code reported ${message.error}.`)
    : undefined;
  return { events, files, error };
}

/** The results of tool calls Claude Code sends back to Claude. */
export function toolResultEvents(message: ToolResultMessage): NewEvent[] {
  // Replays repeat messages the run already sent.
  if ('isReplay' in message) return [];
  const content = message.message.content;
  if (!Array.isArray(content)) return [];
  const events: NewEvent[] = [];
  for (const block of content) {
    if (block.type !== 'tool_result') continue;
    events.push({
      kind: 'toolResult',
      toolUseId: block.tool_use_id,
      text: cap(resultText(block.content), MAX_TOOL_CHARS),
      isError: block.is_error === true,
    });
  }
  return events;
}

/** How a turn ended, as an event. */
export function resultEvent(
  message: ResultMessage,
): Extract<NewEvent, { kind: 'result' }> {
  const isError = message.is_error || message.subtype !== 'success';
  const text =
    message.subtype === 'success' ? message.result : message.errors.join('\n');
  return {
    kind: 'result',
    text: cap(text, MAX_TEXT_CHARS),
    isError,
    turns: message.num_turns,
  };
}

/** The file a tool call changes, relative to the run's folder if inside it. */
function fileOf(
  folder: string,
  tool: string,
  input: unknown,
): NewFile | undefined {
  const spec = FILE_TOOLS[tool];
  if (!spec || typeof input !== 'object' || input === null) return undefined;
  const path = (input as Record<string, unknown>)[spec.field];
  if (typeof path !== 'string' || !path || path.includes('\0'))
    return undefined;
  const absolute = resolve(folder, path);
  const inside = relative(folder, absolute);
  return {
    path:
      inside && !inside.startsWith('..') && !isAbsolute(inside)
        ? inside
        : absolute,
    change: spec.change,
  };
}

/** The text of a tool result's content, which is a string or blocks. */
function resultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const parts: string[] = [];
  for (const block of content as unknown[]) {
    if (typeof block !== 'object' || block === null) continue;
    const { type, text } = block as { type?: unknown; text?: unknown };
    if (type === 'text' && typeof text === 'string') parts.push(text);
    else if (type === 'image') parts.push('[image]');
    if (parts.join('\n').length > MAX_TOOL_CHARS) break;
  }
  return parts.join('\n');
}
