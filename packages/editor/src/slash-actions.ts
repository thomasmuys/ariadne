import {
  DATABASE_BLOCK_NODE,
  EMPTY_DATABASE_BLOCK,
  TASKS_BLOCK_NODE,
} from '@ariadne/contracts';
import type { Editor, Range } from '@tiptap/core';
import type { PageEditorOptions } from './editor-options.ts';
import type { createPlacer } from './placing.ts';
import { applyBlockCommand, type SlashCommand } from './slash-menu.ts';

/** What the slash menu runs in one editor for commands that need the app. */
export interface SlashActions {
  commands: SlashCommand[];
  image?: (at: number) => Promise<void>;
  file?: (at: number) => Promise<void>;
  embed?: (at: number) => Promise<void>;
  web?: (at: number) => Promise<void>;
  artifact?: (at: number) => Promise<void>;
  archived?: (at: number) => Promise<void>;
  database?: (at: number) => Promise<void>;
  tasks?: (range: Range) => boolean;
  linkedView?: (range: Range) => boolean;
}

/** The slash menu's app-backed commands, for each page editor. */
export const slashActions = new WeakMap<Editor, SlashActions>();

/** The commands the slash menu offers in this editor. */
export function slashCommands(editor: Editor): SlashCommand[] {
  const commands = slashActions.get(editor)?.commands ?? [];
  return editor.can().setColumns(2)
    ? commands
    : commands.filter(({ id }) => id !== 'columns2' && id !== 'columns3');
}

/** Commands that ask the app for something before their block goes in. */
const ASKED = [
  'image',
  'file',
  'embed',
  'web',
  'artifact',
  'archived',
  'database',
] as const;

const isAsked = (id: SlashCommand['id']): id is (typeof ASKED)[number] =>
  (ASKED as readonly string[]).includes(id);

/**
 * Runs the slash menu command the user chose, in place of the typed
 * `/query` at `range`. Image, embed, artifact, archived file and database
 * ask the app first and insert where the command was typed, even if the
 * page changed meanwhile.
 */
export function runSlashCommand(
  editor: Editor,
  range: Range,
  id: SlashCommand['id'],
): boolean {
  if (editor.isDestroyed) return false;
  const actions = slashActions.get(editor);
  if (isAsked(id)) {
    const action = actions?.[id];
    if (!action) return false;
    editor.chain().focus().deleteRange(range).run();
    void action(range.from);
    return true;
  }
  switch (id) {
    case 'tasks':
    case 'linkedView':
      return actions?.[id]?.(range) ?? false;
    case 'task':
      // The task menu takes over from here.
      return editor
        .chain()
        .focus()
        .insertContentAt(range, { type: 'text', text: '/task ' })
        .run();
    default:
      return applyBlockCommand(editor, range, id);
  }
}

/**
 * The slash actions for blocks the app draws: a tasks block, a database
 * made inside the page, and a linked view, which asks for its database in
 * the block itself.
 */
export function appBlockActions(
  editor: () => Editor,
  {
    tasksBlocks,
    databaseBlocks,
  }: {
    tasksBlocks: PageEditorOptions['tasksBlocks'] | undefined;
    databaseBlocks: PageEditorOptions['databaseBlocks'] | undefined;
  },
  { remember, recall, insertBlockAt }: ReturnType<typeof createPlacer>,
): Pick<SlashActions, 'tasks' | 'database' | 'linkedView'> {
  /** Puts a block of `name` with `attrs` where `range` was typed. */
  const place = (range: Range, name: string, attrs: object) => {
    editor().chain().focus().deleteRange(range).run();
    const node = editor().schema.nodes[name]!.create(attrs);
    insertBlockAt(range.from, node);
    return true;
  };
  return {
    tasks: (range) =>
      !!tasksBlocks && place(range, TASKS_BLOCK_NODE, tasksBlocks.defaults()),
    linkedView: (range) =>
      !!databaseBlocks &&
      place(range, DATABASE_BLOCK_NODE, EMPTY_DATABASE_BLOCK),
    database: async (at) => {
      const spot = remember(at);
      const attrs = await databaseBlocks?.createInline();
      const now = editor();
      if (!attrs || now.isDestroyed) return;
      const node = now.schema.nodes[DATABASE_BLOCK_NODE]!.create(attrs);
      insertBlockAt(recall(spot) ?? now.state.selection.from, node);
    },
  };
}
