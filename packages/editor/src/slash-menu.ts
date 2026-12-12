import { DIAGRAM_LANGUAGE, MATH_BLOCK_NODE } from '@ariadne/contracts';
import { Extension, type Editor, type Range } from '@tiptap/core';
import {
  dismissSuggest,
  suggestKey,
  suggestOpen,
  suggestPlugin,
  type SuggestMenu,
} from './suggest.ts';
import type { PageEditorOptions } from './editor-options.ts';
import { blockInPlace, insertInlineMath } from './math.ts';

/** A block the slash menu can make. */
export type SlashCommandId =
  | 'text'
  | 'heading1'
  | 'heading2'
  | 'heading3'
  | 'bulletList'
  | 'orderedList'
  | 'todoList'
  | 'quote'
  | 'divider'
  | 'code'
  | 'math'
  | 'inlineMath'
  | 'diagram'
  | 'table'
  | 'callout'
  | 'toggle'
  | 'columns2'
  | 'columns3'
  | 'image'
  | 'file'
  | 'embed'
  | 'web'
  | 'artifact'
  | 'archived'
  | 'task'
  | 'tasks'
  | 'database'
  | 'linkedView';

export interface SlashCommand {
  id: SlashCommandId;
  title: string;
  /** A few words on what it makes, shown beside the title. */
  hint: string;
  /** Other words that find it, such as `h1` or `checkbox`. */
  keywords: readonly string[];
}

/** Every command, in menu order. Some need the app (see `slashCommands`). */
export const SLASH_COMMANDS: readonly SlashCommand[] = [
  {
    id: 'text',
    title: 'Text',
    hint: 'Plain paragraph',
    keywords: ['paragraph', 'plain', 'p'],
  },
  {
    id: 'heading1',
    title: 'Heading 1',
    hint: 'Large section title',
    keywords: ['h1', 'title'],
  },
  {
    id: 'heading2',
    title: 'Heading 2',
    hint: 'Medium section title',
    keywords: ['h2', 'subtitle'],
  },
  {
    id: 'heading3',
    title: 'Heading 3',
    hint: 'Small section title',
    keywords: ['h3'],
  },
  {
    id: 'bulletList',
    title: 'Bulleted list',
    hint: 'List with dots',
    keywords: ['ul', 'unordered', 'bullets'],
  },
  {
    id: 'orderedList',
    title: 'Numbered list',
    hint: 'List with numbers',
    keywords: ['ol', 'ordered', 'numbers'],
  },
  {
    id: 'todoList',
    title: 'To-do list',
    hint: 'Checkboxes to tick off',
    keywords: ['todo', 'checkbox', 'checklist'],
  },
  {
    id: 'quote',
    title: 'Quote',
    hint: 'Quoted text',
    keywords: ['blockquote', 'citation'],
  },
  {
    id: 'divider',
    title: 'Divider',
    hint: 'Line between sections',
    keywords: ['hr', 'rule', 'line', 'separator'],
  },
  {
    id: 'code',
    title: 'Code',
    hint: 'Code with highlighting',
    keywords: ['codeblock', 'pre', 'snippet', 'syntax'],
  },
  {
    id: 'math',
    title: 'Block equation',
    hint: 'Math on its own line, in TeX',
    keywords: ['math', 'equation', 'formula', 'latex', 'tex', 'katex'],
  },
  {
    id: 'inlineMath',
    title: 'Inline equation',
    hint: 'Math inside a line of text',
    keywords: ['math', 'equation', 'formula', 'latex', 'tex', 'katex'],
  },
  {
    id: 'diagram',
    title: 'Diagram',
    hint: 'Flowchart or other Mermaid diagram',
    keywords: ['mermaid', 'flowchart', 'chart', 'graph', 'sequence', 'state'],
  },
  {
    id: 'table',
    title: 'Table',
    hint: 'Rows and columns',
    keywords: ['grid', 'stats', 'columns', 'rows'],
  },
  {
    id: 'callout',
    title: 'Callout',
    hint: 'Note or warning with an icon',
    keywords: ['note', 'warning', 'tip', 'info', 'alert', 'admonition'],
  },
  {
    id: 'toggle',
    title: 'Toggle',
    hint: 'Section that folds away',
    keywords: ['fold', 'collapse', 'details', 'expand', 'accordion'],
  },
  {
    id: 'columns2',
    title: '2 columns',
    hint: 'Blocks side by side',
    keywords: ['columns', 'side', 'layout', 'split'],
  },
  {
    id: 'columns3',
    title: '3 columns',
    hint: 'Three blocks side by side',
    keywords: ['columns', 'side', 'layout', 'split'],
  },
  {
    id: 'image',
    title: 'Image',
    hint: 'Upload a picture',
    keywords: ['picture', 'photo', 'upload'],
  },
  {
    id: 'file',
    title: 'File',
    // Not "video": that word finds Embed, for YouTube and Vimeo links.
    hint: 'PDF, sound clip or any other file',
    keywords: ['pdf', 'audio', 'mp3', 'attachment', 'document', 'upload'],
  },
  {
    id: 'embed',
    title: 'Embed',
    hint: 'Video or link card',
    keywords: ['video', 'youtube', 'vimeo', 'link', 'url', 'card'],
  },
  {
    id: 'web',
    title: 'Web page',
    hint: 'A live website in the page',
    keywords: ['website', 'site', 'iframe', 'live', 'browser'],
  },
  {
    id: 'artifact',
    title: 'Artifact',
    hint: 'A calculator, chart or tool the chat made',
    keywords: ['calculator', 'chart', 'tool', 'app', 'widget'],
  },
  {
    id: 'archived',
    title: 'Archived file',
    hint: 'Put back a file no page uses',
    keywords: ['archive', 'restore', 'image', 'picture', 'attachment'],
  },
  {
    id: 'task',
    title: 'Task',
    hint: 'Mention or create a task',
    keywords: ['mention', 'todo'],
  },
  {
    id: 'tasks',
    title: 'Task list',
    hint: 'Live list or board of tasks',
    keywords: ['tasks', 'board', 'database', 'view', 'query'],
  },
  {
    id: 'database',
    title: 'Database',
    hint: 'A table of pages inside this page',
    keywords: ['table', 'inline', 'rows', 'properties', 'board'],
  },
  {
    id: 'linkedView',
    title: 'Linked view',
    hint: 'A view of a database from elsewhere',
    keywords: ['database', 'view', 'linked', 'embed', 'table'],
  },
];

/**
 * The commands that match `query`: titles that start with it, then a word in
 * the title, then a keyword, then any part of the title. With nothing typed,
 * all of them in menu order.
 */
export function matchSlashCommands(
  commands: readonly SlashCommand[],
  query: string,
): SlashCommand[] {
  const wanted = query.trim().toLocaleLowerCase();
  if (!wanted) return [...commands];
  const rank = (command: SlashCommand): number => {
    const title = command.title.toLocaleLowerCase();
    if (title.startsWith(wanted)) return 0;
    if (title.split(/[\s-]+/).some((word) => word.startsWith(wanted))) return 1;
    if (command.keywords.some((word) => word.startsWith(wanted))) return 2;
    if (title.replace(/[\s-]+/g, '').includes(wanted.replace(/[\s-]+/g, ''))) {
      return 3;
    }
    return -1;
  };
  return commands
    .map((command, index) => ({ command, index, rank: rank(command) }))
    .filter(({ rank }) => rank >= 0)
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map(({ command }) => command);
}

const menuKey = suggestKey('slashMenu');
/** Longest query; past this, `/` is just text. */
const MAX_QUERY = 24;

/**
 * The `/query` before the cursor, if any: `/` at the start of a line or after
 * a space, then a word without spaces. `/task` is left to the task menu.
 */
export function findSlashQuery(
  textBefore: string,
  cursor: number,
): { query: string; range: Range } | undefined {
  const at = textBefore.lastIndexOf('/');
  if (at === -1) return undefined;
  if (at > 0 && !/\s/.test(textBefore[at - 1]!)) return undefined;
  const query = textBefore.slice(at + 1);
  if (query.length > MAX_QUERY || /[\s￼/]/.test(query)) return undefined;
  if (query === 'task') return undefined;
  return {
    query,
    range: { from: cursor - (textBefore.length - at), to: cursor },
  };
}

/**
 * Watches for `/` in text and hands the query to `menu`, which shows the
 * blocks to pick from and runs `runSlashCommand` with the choice.
 */
export const SlashMenu = Extension.create<{ menu: SuggestMenu | undefined }>({
  name: 'slashMenu',

  addOptions() {
    return { menu: undefined };
  },

  addProseMirrorPlugins() {
    const menu = this.options.menu;
    return menu ? [suggestPlugin(menuKey, findSlashQuery, menu)] : [];
  },
});

/** The slash menu's commands that the app can carry out with `options`. */
export function offeredCommands(options: {
  [K in keyof PageEditorOptions]?: PageEditorOptions[K] | undefined;
}): SlashCommand[] {
  const picks = !!options.chooseFiles;
  const needs: Partial<Record<SlashCommand['id'], boolean>> = {
    image: !!options.uploadImage && picks,
    file: !!options.uploadFile && picks,
    embed: !!options.askEmbedUrl,
    web: !!options.askEmbedUrl,
    artifact: !!options.chooseArtifact,
    archived: !!options.chooseArchivedFile,
    task: !!options.taskMenu,
    tasks: !!options.tasksBlocks,
    database: !!options.databaseBlocks,
    linkedView: !!options.databaseBlocks,
  };
  return SLASH_COMMANDS.filter(({ id }) => needs[id] ?? true);
}

/** Closes the slash menu, as Escape does, until `/` is typed again. */
export function dismissSlashMenu(editor: Editor): void {
  dismissSuggest(editor, menuKey);
}

/** True while the slash menu is open in this editor. */
export function slashMenuOpen(editor: Editor): boolean {
  return suggestOpen(editor, menuKey);
}

/** The size of a table the slash menu makes. */
const TABLE = { rows: 3, cols: 3, withHeaderRow: true };

/** Whether the cursor is in a table. */
function inTable(editor: Editor): boolean {
  const { $from } = editor.state.selection;
  for (let depth = $from.depth; depth > 0; depth--) {
    if ($from.node(depth).type.name === 'table') return true;
  }
  return false;
}

/** Unfolds the toggle the cursor is in, if it is folded. */
export function openToggleAround(editor: Editor): void {
  const { $from } = editor.state.selection;
  for (let depth = $from.depth; depth > 0; depth--) {
    if ($from.node(depth).type.name !== 'details') continue;
    const dom = editor.view.nodeDOM($from.before(depth));
    if (!(dom instanceof HTMLElement) || dom.classList.contains('is-open')) {
      return;
    }
    dom.querySelector<HTMLButtonElement>(':scope > button')?.click();
    return;
  }
}

/**
 * Turns the line where `/query` was typed into the chosen block, and removes
 * the typed text. Commands that need the app (image, embed, task) are run by
 * the page editor instead; here they return false.
 */
export function applyBlockCommand(
  editor: Editor,
  range: Range,
  id: SlashCommandId,
): boolean {
  // A block that can't go here (a heading inside a list item) leaves the
  // typed text alone rather than deleting it and doing nothing.
  // Table cells hold plain paragraphs, as in a Markdown table.
  if (inTable(editor) && id !== 'text' && id !== 'inlineMath') return false;
  const tryChain = () => editor.can().chain().deleteRange(range);
  const fits: Record<string, () => boolean> = {
    text: () => editor.isActive('paragraph') || tryChain().setParagraph().run(),
    heading1: () => tryChain().setHeading({ level: 1 }).run(),
    heading2: () => tryChain().setHeading({ level: 2 }).run(),
    heading3: () => tryChain().setHeading({ level: 3 }).run(),
    quote: () =>
      editor.isActive('blockquote') || tryChain().setBlockquote().run(),
    divider: () => tryChain().setHorizontalRule().run(),
    code: () => tryChain().setCodeBlock().run(),
    diagram: () =>
      tryChain().setCodeBlock({ language: DIAGRAM_LANGUAGE }).run(),
    table: () => tryChain().insertTable(TABLE).run(),
    callout: () => tryChain().setCallout().run(),
    toggle: () => tryChain().setDetails().run(),
    columns2: () => tryChain().setColumns(2).run(),
    columns3: () => tryChain().setColumns(3).run(),
  };
  if (fits[id] && !fits[id]()) return false;
  const chain = editor.chain().focus().deleteRange(range);
  switch (id) {
    case 'text':
      return chain.setParagraph().run();
    case 'heading1':
    case 'heading2':
    case 'heading3':
      return chain
        .setHeading({ level: Number(id.slice(-1)) as 1 | 2 | 3 })
        .run();
    case 'bulletList':
      return editor.isActive('bulletList')
        ? chain.run()
        : chain.toggleBulletList().run();
    case 'orderedList':
      return editor.isActive('orderedList')
        ? chain.run()
        : chain.toggleOrderedList().run();
    case 'todoList':
      return editor.isActive('taskList')
        ? chain.run()
        : chain.toggleTaskList().run();
    case 'quote':
      return editor.isActive('blockquote')
        ? chain.run()
        : chain.setBlockquote().run();
    case 'divider':
      return chain.setHorizontalRule().run();
    case 'code':
      return chain.setCodeBlock().run();
    case 'diagram':
      return chain.setCodeBlock({ language: DIAGRAM_LANGUAGE }).run();
    case 'math': {
      const type = editor.schema.nodes[MATH_BLOCK_NODE];
      return !!type && chain.command(({ tr }) => blockInPlace(tr, type)).run();
    }
    case 'inlineMath':
      return chain.run() && insertInlineMath(editor);
    case 'table':
      return chain.insertTable(TABLE).run();
    case 'callout':
      return chain.setCallout().run();
    case 'columns2':
    case 'columns3':
      return chain.setColumns(id === 'columns2' ? 2 : 3).run();
    case 'toggle': {
      if (!chain.setDetails().run()) return false;
      // A new toggle opens, so what goes in it can be typed straight away.
      openToggleAround(editor);
      return true;
    }
    default:
      return false;
  }
}
