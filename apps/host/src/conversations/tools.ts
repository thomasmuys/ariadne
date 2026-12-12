import type { ConversationRef, Page, Task } from '@ariadne/contracts';
import { SUGGEST_MEMORY } from './memory-tool.ts';

/** A call the model made to one of the workspace tools, without its prefix. */
export interface ToolCall {
  name: string;
  input: unknown;
}

/** What a write tool changes, which caps how many one reply may make. */
export type WriteKind =
  'project' | 'page' | 'task' | 'artifact' | 'comment' | 'mail' | 'file';

/**
 * Which of the agents' MCP tools the chat gets. It reads freely, and creates
 * and changes a few projects, pages, tasks and other items per reply, each of
 * which the user can undo from the reply (see `changes.ts`).
 */
export const TOOLS = {
  read: [
    'list_pages',
    'search_pages',
    'search_by_meaning',
    'read_page',
    'page_links',
    'list_trash',
    'page_history',
    'list_tasks',
    'search_tasks',
    'read_task',
    'read_task_activity',
    'list_today',
    'list_upcoming',
    'search_events',
    'needs_you',
    'list_calendar_events',
    'read_calendar_event',
    'get_meeting_alert',
    'list_comments',
    'list_projects',
    'find_project',
    'search_project_files',
    'list_shared_files',
    'read_shared_file',
    'list_artifacts',
    'read_artifact',
    'list_mail',
    'list_mail_folders',
    'search_mail',
    'read_mail',
    'list_mail_for_later',
    'list_mail_unsubscribe',
    'list_databases',
    'get_database',
    'query_database',
    'export_csv',
    'find_conversations',
    'usage_summary',
    'usage_limits',
  ],
  /** Saves nothing: the user chooses under the reply (see `memory-tool.ts`). */
  suggest: [SUGGEST_MEMORY],
  write: {
    create_project: 'project',
    update_project: 'project',
    move_project: 'project',
    create_page: 'page',
    duplicate_page: 'page',
    move_page: 'page',
    set_page_icon: 'page',
    daily_note: 'page',
    restore_page: 'page',
    restore_page_version: 'page',
    append_to_page: 'page',
    replace_in_page: 'page',
    rename_page: 'page',
    add_rows: 'page',
    add_row_from_template: 'page',
    create_template: 'page',
    set_default_template: 'page',
    duplicate_database: 'page',
    import_csv: 'page',
    update_rows: 'page',
    add_property: 'page',
    change_property: 'page',
    delete_property: 'page',
    create_task: 'task',
    update_task: 'task',
    plan_today: 'task',
    remove_from_today: 'task',
    create_artifact: 'artifact',
    update_artifact: 'artifact',
    add_comment: 'comment',
    reply_to_comment: 'comment',
    add_task_comment: 'comment',
    archive_mail: 'mail',
    delete_mail: 'mail',
    move_mail: 'mail',
    mark_mail_read: 'mail',
    mark_mail_unread: 'mail',
    snooze_mail: 'mail',
    draft_mail_reply: 'mail',
    draft_new_mail: 'mail',
    add_shared_file: 'file',
    new_shared_folder: 'file',
    rename_shared_file: 'file',
  } as Record<string, WriteKind | undefined>,
  /**
   * Most writes per reply. Page edits also go through the open editor's
   * Ctrl+Z; tasks, artifacts and comments do not, so fewer of them.
   */
  maxWrites: {
    project: 3,
    page: 10,
    task: 5,
    artifact: 3,
    comment: 5,
    mail: 5,
    file: 5,
  } satisfies Record<WriteKind, number>,
  /** Most model turns in one reply, counting each round of tool use. */
  maxTurns: 16,
  /** Kept out of the model's sight altogether: no undo for these yet. */
  hidden: [
    'set_meeting_alert',
    'delete_page',
    'delete_task',
    'resolve_comment',
    'edit_task_comment',
    'delete_task_comment',
    'archive_project',
    // Sends a request or a mail for the user that can't be taken back:
    // the user presses Unsubscribe in the Mail view.
    'unsubscribe_mail',
  ],
};

/** Said to the model for any tool outside the assistant's own. */
export const NOT_ALLOWED =
  'The chat may only read the workspace and mail, create and change projects, pages, tasks and artifacts, comment on pages and tasks, add, rename and make folders in shared files, and archive, delete, mark read or unread, snooze and draft mail.';

/**
 * What one reply may still do: read freely, suggest facts, and change
 * workspace items up to their caps, but never a Memory page.
 * The same for every provider.
 */
export class ToolGate {
  readonly #memoryPageIds: readonly string[];
  readonly #writes = {
    project: 0,
    page: 0,
    task: 0,
    artifact: 0,
    comment: 0,
    mail: 0,
    file: 0,
  };

  constructor(memoryPageIds: readonly string[] = []) {
    this.#memoryPageIds = memoryPageIds;
  }

  /**
   * Why the model may not call workspace tool `name` with `input`, or
   * undefined when it may. A change allowed counts towards its cap, even if
   * it then fails.
   */
  refusal(name: string, input: unknown): string | undefined {
    if (TOOLS.read.includes(name) || TOOLS.suggest.includes(name))
      return undefined;
    const kind = TOOLS.write[name];
    if (!kind) return NOT_ALLOWED;
    const page = pageOf(kind, input);
    if (page !== undefined && this.#memoryPageIds.includes(page))
      return 'Only the user changes a Memory page. Suggest a fact with suggest_memory instead.';
    if (this.#writes[kind] >= TOOLS.maxWrites[kind])
      return `That is the most changes to ${kind}s one reply may make. Tell the user what else you would change.`;
    this.#writes[kind] += 1;
    return undefined;
  }
}

/**
 * The page a page edit or a new comment is on, which the model named. A
 * reply to a thread leaves the page's text as it is, so it may answer one
 * on the Memory page.
 */
const pageOf = (kind: WriteKind, input: unknown): string | undefined => {
  if (kind === 'page') return field(input, 'id');
  if (kind === 'comment') return field(input, 'page_id');
  return undefined;
};

/** Whether the assistant offers workspace tool `name` at all. */
export const offered = (name: string): boolean =>
  TOOLS.read.includes(name) ||
  TOOLS.suggest.includes(name) ||
  TOOLS.write[name] !== undefined;

/** A string field of a tool's input, which the model wrote. */
export const field = (input: unknown, name: string): string | undefined => {
  if (typeof input !== 'object' || input === null) return undefined;
  const value = (input as Record<string, unknown>)[name];
  return typeof value === 'string' ? value : undefined;
};

/** Cuts a model-written value down to something short to show. */
const quote = (value: string | undefined) =>
  value === undefined
    ? ''
    : ` “${value.length > 60 ? `${value.slice(0, 59)}…` : value}”`;

/** Steps in words for tools whose input says nothing worth showing. */
const STEPS: Record<string, string | undefined> = {
  list_pages: 'Listing pages',
  list_calendar_events: 'Reading the agenda',
  read_calendar_event: 'Reading an event',
  get_meeting_alert: 'Checking meeting notifications',
  duplicate_page: 'Duplicating a page',
  move_page: 'Moving a page',
  set_page_icon: 'Changing a page icon',
  daily_note: 'Opening a daily note',
  list_trash: 'Looking in the trash',
  restore_page: 'Restoring a page from the trash',
  page_history: 'Reading page history',
  restore_page_version: 'Restoring a page version',
  list_tasks: 'Listing tasks',
  needs_you: 'Checking what needs you',
  read_page: 'Reading a page',
  page_links: 'Reading a page',
  list_comments: 'Reading a page',
  read_task: 'Reading a task',
  read_task_activity: 'Reading a task',
  add_task_comment: 'Commenting on a task',
  list_projects: 'Looking at projects',
  find_project: 'Looking at projects',
  list_artifacts: 'Listing artifacts',
  read_artifact: 'Reading an artifact',
  update_artifact: 'Changing an artifact',
  append_to_page: 'Editing a page',
  replace_in_page: 'Editing a page',
  add_comment: 'Commenting on a page',
  reply_to_comment: 'Replying to a comment',
  [SUGGEST_MEMORY]: 'Suggesting something to remember',
  list_mail: 'Looking at mail',
  list_mail_folders: 'Looking at mail folders',
  read_mail: 'Reading mail',
  archive_mail: 'Archiving mail',
  delete_mail: 'Deleting mail',
  move_mail: 'Moving mail',
  mark_mail_read: 'Marking mail read',
  mark_mail_unread: 'Marking mail unread',
  snooze_mail: 'Snoozing mail',
  list_mail_for_later: 'Looking at snoozed and scheduled mail',
  list_mail_unsubscribe: 'Looking at how to unsubscribe',
  draft_mail_reply: 'Writing a reply draft',
  draft_new_mail: 'Writing a new mail draft',
  list_shared_files: 'Looking at shared files',
  read_shared_file: 'Reading a shared file',
  new_shared_folder: 'Making a folder in shared files',
  rename_shared_file: 'Renaming a shared file',
  list_databases: 'Listing databases',
  get_database: 'Reading a database',
  query_database: 'Reading a database',
  add_rows: 'Adding rows',
  add_row_from_template: 'Adding a row from a template',
  set_default_template: 'Choosing the default template',
  duplicate_database: 'Duplicating a database',
  export_csv: 'Reading a database as CSV',
  update_rows: 'Changing rows',
  change_property: 'Changing a property',
  delete_property: 'Deleting a property',
};

/** Steps that quote one field of the input: the words, and which field. */
const QUOTED_STEPS: Record<string, [string, string] | undefined> = {
  search_pages: ['Searching for', 'query'],
  search_tasks: ['Searching for', 'query'],
  search_by_meaning: ['Searching for', 'query'],
  search_project_files: ['Searching files for', 'query'],
  search_events: ['Searching events for', 'query'],
  search_mail: ['Searching mail for', 'query'],
  create_project: ['Creating project', 'name'],
  update_project: ['Changing project', 'project'],
  move_project: ['Moving project', 'project'],
  create_page: ['Creating page', 'title'],
  rename_page: ['Renaming a page to', 'title'],
  create_task: ['Creating task', 'title'],
  create_artifact: ['Making artifact', 'title'],
  update_task: ['Changing task', 'task'],
  add_property: ['Adding property', 'name'],
  create_template: ['Adding template', 'title'],
  import_csv: ['Importing a CSV as', 'title'],
  add_shared_file: ['Adding to shared files', 'name'],
};

/** What a tool call is doing, in words for the user while it works. */
export function toolStep({ name, input }: ToolCall): string | undefined {
  const quoted = QUOTED_STEPS[name];
  if (quoted) return `${quoted[0]}${quote(field(input, quoted[1]))}`;
  return STEPS[name];
}

/**
 * The page or task a finished call read, named as it is now. Searches and
 * lists read nothing in particular.
 */
export function refOf(
  { pages, tasks }: { pages: () => Page[]; tasks: () => Task[] },
  call: ToolCall,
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
    case 'page_history':
    case 'read_page':
      return page(field(call.input, 'id'));
    case 'read_task':
      return task(field(call.input, 'task'));
    default:
      return undefined;
  }
}
