import type { ConversationRef, Page, Task } from '@ariadne/contracts';

/** A call the model made to one of the workspace tools, without its prefix. */
export interface ToolCall {
  name: string;
  input: unknown;
}

/**
 * Which of the agents' MCP tools the chat gets. It reads freely and creates a
 * few pages and tasks per reply; changing or deleting what is there waits
 * until the user can undo it (#451).
 */
export const TOOLS = {
  read: [
    'list_pages',
    'search_pages',
    'search_by_meaning',
    'read_page',
    'page_links',
    'list_tasks',
    'search_tasks',
    'read_task',
    'list_comments',
    'list_projects',
    'find_project',
  ],
  create: { create_page: 'page', create_task: 'task' } as Record<
    string,
    'page' | 'task' | undefined
  >,
  /** Tasks cannot be taken back with Ctrl+Z, so fewer of them. */
  maxCreates: { page: 5, task: 5 },
  /** Kept out of the model's sight altogether. */
  hidden: [
    'append_to_page',
    'replace_in_page',
    'rename_page',
    'delete_page',
    'update_task',
    'add_comment',
    'reply_to_comment',
    'resolve_comment',
  ],
};

const field = (input: unknown, name: string): string | undefined => {
  if (typeof input !== 'object' || input === null) return undefined;
  const value = (input as Record<string, unknown>)[name];
  return typeof value === 'string' ? value : undefined;
};

/** Cuts a model-written value down to something short to show. */
const quote = (value: string | undefined) =>
  value === undefined
    ? ''
    : ` “${value.length > 60 ? `${value.slice(0, 59)}…` : value}”`;

/** What a tool call is doing, in words for the user while it works. */
export function toolStep(call: ToolCall): string | undefined {
  const { name, input } = call;
  switch (name) {
    case 'search_pages':
    case 'search_tasks':
    case 'search_by_meaning':
      return `Searching for${quote(field(input, 'query'))}`;
    case 'list_pages':
      return 'Listing pages';
    case 'list_tasks':
      return 'Listing tasks';
    case 'read_page':
    case 'page_links':
    case 'list_comments':
      return 'Reading a page';
    case 'read_task':
      return 'Reading a task';
    case 'list_projects':
    case 'find_project':
      return 'Looking at projects';
    case 'create_page':
      return `Creating page${quote(field(input, 'title'))}`;
    case 'create_task':
      return `Creating task${quote(field(input, 'title'))}`;
    default:
      return undefined;
  }
}

/** The last `(id: …)` in a tool's answer: what create tools return. */
const CREATED_ID =
  /\(id: ([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)\.?$/;

/**
 * The page or task a finished call read or created, named as it is now.
 * Searches and lists read nothing in particular.
 */
export function refOf(
  { pages, tasks }: { pages: () => Page[]; tasks: () => Task[] },
  call: ToolCall,
  result: string,
): ConversationRef | undefined {
  const page = (id: string | undefined) => {
    const found = id && pages().find((p) => p.id === id);
    return found
      ? { kind: 'page' as const, id: found.id, title: found.title }
      : undefined;
  };
  const task = (ref: string | undefined) => {
    const key = ref?.trim().toUpperCase();
    const found =
      key && tasks().find((t) => t.id === ref || t.key.toUpperCase() === key);
    return found
      ? {
          kind: 'task' as const,
          id: found.id,
          title: `${found.key} ${found.title}`,
        }
      : undefined;
  };
  switch (call.name) {
    case 'read_page':
      return page(field(call.input, 'id'));
    case 'read_task':
      return task(field(call.input, 'task'));
    case 'create_page':
      return page(CREATED_ID.exec(result.trim())?.[1]);
    case 'create_task':
      return task(CREATED_ID.exec(result.trim())?.[1]);
    default:
      return undefined;
  }
}
