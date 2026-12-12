// @vitest-environment happy-dom
import { ALL_TASKS_BLOCK, FILE_NODE, fileUrl } from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import {
  createPageEditor,
  dismissSlashMenu,
  embedFor,
  findSlashQuery,
  matchSlashCommands,
  runSlashCommand,
  SLASH_COMMANDS,
  slashCommands,
  slashMenuOpen,
  taskMenuOpen,
  type Editor,
  type PageEditorOptions,
  type SuggestQuery,
} from './index.ts';

const editors: Editor[] = [];
afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
});

function setup(options: Partial<PageEditorOptions> = {}) {
  const queries: (SuggestQuery | undefined)[] = [];
  const element = document.createElement('div');
  document.body.append(element);
  const editor = createPageEditor({
    element,
    doc: new Y.Doc(),
    slashMenu: { onQuery: (q) => queries.push(q), onKey: () => false },
    taskMenu: { onQuery: () => {}, onKey: () => false },
    ...options,
  });
  editors.push(editor);
  return { editor, queries };
}

/** Types `text` one character at a time, the way input rules see it. */
function type(editor: Editor, text: string): void {
  for (const char of text) {
    const { from, to } = editor.state.selection;
    const view = editor.view;
    const handled = view.someProp('handleTextInput', (f) =>
      f(view, from, to, char, () => view.state.tr.insertText(char, from, to)),
    );
    if (!handled) view.dispatch(view.state.tr.insertText(char, from, to));
  }
}

/** Types `/query` and runs the first command the menu would show. */
function slash(
  editor: Editor,
  queries: (SuggestQuery | undefined)[],
  query: string,
) {
  type(editor, `/${query}`);
  const open = queries.at(-1);
  if (!open) throw new Error('menu did not open');
  const [first] = matchSlashCommands(slashCommands(editor), open.query);
  if (!first) throw new Error(`nothing matches ${query}`);
  return runSlashCommand(editor, open.range, first.id);
}

const blocks = (editor: Editor) =>
  editor.getJSON().content?.map((node) => node.type);

describe('finding /query', () => {
  it('finds / at the start of a line or after a space', () => {
    expect(findSlashQuery('/', 2)).toEqual({
      query: '',
      range: { from: 1, to: 2 },
    });
    expect(findSlashQuery('see /hea', 9)).toEqual({
      query: 'hea',
      range: { from: 5, to: 9 },
    });
  });

  it('ignores slashes in words, paths, long text and /task', () => {
    expect(findSlashQuery('and/or', 7)).toBeUndefined();
    expect(findSlashQuery('http://x', 9)).toBeUndefined();
    expect(findSlashQuery('/usr/bin', 9)).toBeUndefined();
    expect(findSlashQuery('/h1 done', 9)).toBeUndefined();
    expect(findSlashQuery(`/${'x'.repeat(40)}`, 42)).toBeUndefined();
    expect(findSlashQuery('/a￼', 4)).toBeUndefined();
    expect(findSlashQuery('/task', 6)).toBeUndefined();
  });
});

describe('matching commands', () => {
  const titles = (query: string) =>
    matchSlashCommands(SLASH_COMMANDS, query).map((c) => c.title);

  it('lists everything in order with nothing typed', () => {
    expect(titles('')).toEqual(SLASH_COMMANDS.map((c) => c.title));
  });

  it('puts title matches before words and keywords', () => {
    expect(titles('h')).toEqual([
      'Heading 1',
      'Heading 2',
      'Heading 3',
      'Divider',
      'Archived file',
    ]);
    expect(titles('h2')).toEqual(['Heading 2']);
    expect(titles('list')).toEqual([
      'Bulleted list',
      'Numbered list',
      'To-do list',
      'Task list',
    ]);
    expect(titles('todo')[0]).toBe('To-do list');
    expect(titles('video')).toEqual(['Embed']);
    expect(titles('zzz')).toEqual([]);
  });
});

describe('the slash menu', () => {
  it('opens on /, follows the query and closes on Escape', () => {
    const { editor, queries } = setup();
    type(editor, 'x /he');
    expect(queries.at(-1)).toMatchObject({
      query: 'he',
      range: { from: 3, to: 6 },
    });
    expect(slashMenuOpen(editor)).toBe(true);
    dismissSlashMenu(editor);
    expect(slashMenuOpen(editor)).toBe(false);
    expect(queries.at(-1)).toBeUndefined();
  });

  it('is off without a menu, and offers only what the app can do', () => {
    const editor = createPageEditor({
      element: document.createElement('div'),
      doc: new Y.Doc(),
    });
    editors.push(editor);
    type(editor, '/');
    expect(slashMenuOpen(editor)).toBe(false);
    expect(slashCommands(editor).map((c) => c.id)).not.toContain('image');
    expect(slashCommands(editor).map((c) => c.id)).not.toContain('file');
    expect(slashCommands(editor).map((c) => c.id)).not.toContain('embed');
    expect(slashCommands(editor).map((c) => c.id)).not.toContain('web');
    expect(slashCommands(editor).map((c) => c.id)).not.toContain('artifact');
    expect(slashCommands(editor).map((c) => c.id)).not.toContain('archived');
    expect(slashCommands(editor).map((c) => c.id)).not.toContain('task');
    expect(slashCommands(editor).map((c) => c.id)).not.toContain('tasks');
    expect(slashCommands(editor).map((c) => c.id)).not.toContain('database');
    const full = setup({
      uploadImage: async () => undefined,
      uploadFile: async () => undefined,
      chooseFiles: async () => [],
      askEmbedUrl: async () => undefined,
      chooseArtifact: async () => undefined,
      chooseArchivedFile: async () => undefined,
      tasksBlocks: {
        mount: () => ({ update: () => {}, destroy: () => {} }),
        defaults: () => ALL_TASKS_BLOCK,
      },
      databaseBlocks: {
        mount: () => ({ update: () => {}, focus: () => {}, destroy: () => {} }),
        createInline: async () => undefined,
      },
    });
    expect(slashCommands(full.editor)).toHaveLength(SLASH_COMMANDS.length);
  });

  it('builds a page from the menu alone', () => {
    const { editor, queries } = setup();
    slash(editor, queries, 'h1');
    type(editor, 'Plan');
    editor.commands.splitBlock();
    slash(editor, queries, 'text');
    type(editor, 'Intro');
    editor.commands.splitBlock();
    slash(editor, queries, 'bul');
    type(editor, 'one');
    editor.commands.splitListItem('listItem');
    editor.commands.liftListItem('listItem');
    slash(editor, queries, 'num');
    type(editor, 'first');
    editor.commands.splitListItem('listItem');
    editor.commands.liftListItem('listItem');
    slash(editor, queries, 'todo');
    type(editor, 'call');
    editor.commands.splitListItem('taskItem');
    editor.commands.liftListItem('taskItem');
    slash(editor, queries, 'quote');
    type(editor, 'wise');
    editor.commands.splitBlock();
    editor.commands.lift('blockquote');
    slash(editor, queries, 'divider');
    slash(editor, queries, 'code');
    type(editor, 'let x');
    expect(blocks(editor)).toEqual([
      'heading',
      'paragraph',
      'bulletList',
      'orderedList',
      'taskList',
      'blockquote',
      'horizontalRule',
      'codeBlock',
      // The editor keeps an empty line at the end.
      'paragraph',
    ]);
    expect(editor.getText()).not.toContain('/');
    expect(editor.getText()).toContain('let x');
  });

  it('turns a line with text into the chosen block, keeping the text', () => {
    const { editor, queries } = setup();
    type(editor, 'Goals /h2');
    const open = queries.at(-1)!;
    runSlashCommand(editor, open.range, 'heading2');
    expect(editor.getJSON().content?.[0]).toMatchObject({
      type: 'heading',
      attrs: { level: 2 },
    });
    expect(editor.state.doc.firstChild?.textContent).toBe('Goals ');
  });

  it('keeps the typed text when the block cannot go there', () => {
    const { editor, queries } = setup();
    editor.commands.setContent('<ul><li><p>item</p></li></ul>');
    editor.commands.setTextSelection(7);
    type(editor, ' /h1');
    const open = queries.at(-1)!;
    expect(runSlashCommand(editor, open.range, 'heading1')).toBe(false);
    expect(editor.getText()).toContain('item /h1');
  });

  it('hands /task to the task menu', () => {
    const { editor, queries } = setup();
    slash(editor, queries, 'tas');
    expect(editor.getText()).toBe('/task ');
    expect(taskMenuOpen(editor)).toBe(true);
    expect(slashMenuOpen(editor)).toBe(false);
  });

  it('inserts chosen images where / was typed', async () => {
    const src = fileUrl('0b7c3a2e-8f6d-4c1a-9e5b-2d4f6a8c0e1f');
    let pick: (files: File[]) => void = () => {};
    const { editor, queries } = setup({
      uploadImage: vi.fn(async () => src),
      chooseFiles: () => new Promise((resolve) => (pick = resolve)),
    });
    editor.commands.setContent('<p>above</p><p></p>');
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    slash(editor, queries, 'image');
    // Typing above while the picker is open must not move the image.
    editor.commands.insertContentAt(1, 'new ');
    pick([new File(['x'], 'a.png', { type: 'image/png' })]);
    await vi.waitFor(() => expect(blocks(editor)).toContain('image'));
    expect(blocks(editor)).toEqual(['paragraph', 'image', 'paragraph']);
    expect(editor.getText()).toContain('new above');
  });

  it('inserts any chosen file as a file block, asking for any type', async () => {
    const src = fileUrl('0b7c3a2e-8f6d-4c1a-9e5b-2d4f6a8c0e1f');
    const chooseFiles = vi.fn(async () => [
      new File(['%PDF-'], 'report.pdf', { type: 'application/pdf' }),
    ]);
    const { editor, queries } = setup({
      uploadFile: async () => ({ src, type: 'application/pdf', size: 5 }),
      chooseFiles,
    });
    slash(editor, queries, 'file');
    await vi.waitFor(() => expect(blocks(editor)).toContain('file'));
    expect(chooseFiles).toHaveBeenCalledWith('any');
    const block = editor.state.doc.firstChild!;
    expect(block.attrs).toEqual({
      src,
      name: 'report.pdf',
      type: 'application/pdf',
      size: 5,
    });
  });

  it('does nothing when the image picker is cancelled', async () => {
    const uploadImage = vi.fn(async () => undefined);
    const { editor, queries } = setup({
      uploadImage,
      chooseFiles: async () => [],
    });
    slash(editor, queries, 'image');
    await Promise.resolve();
    expect(uploadImage).not.toHaveBeenCalled();
    expect(blocks(editor)).toEqual(['paragraph']);
  });

  it('embeds a video, or a link card for other addresses', async () => {
    const answers = ['https://youtu.be/dQw4w9WgXcQ', 'https://example.com/a'];
    const previewLink = vi.fn(async (url: string) => ({
      url,
      title: 'Example',
      description: '',
      siteName: '',
      image: '',
    }));
    const { editor, queries } = setup({
      askEmbedUrl: async () => answers.shift(),
      previewLink,
    });
    slash(editor, queries, 'embed');
    await vi.waitFor(() => expect(blocks(editor)).toContain('videoEmbed'));
    slash(editor, queries, 'embed');
    await vi.waitFor(() => expect(blocks(editor)).toContain('linkCard'));
    expect(previewLink).toHaveBeenCalledWith('https://example.com/a');
  });

  it('shows a live web page for /web, asking for its address', async () => {
    const askEmbedUrl = vi.fn(async () => ' https://thomas.itch.io/labyrinth ');
    const { editor, queries } = setup({ askEmbedUrl });
    expect(matchSlashCommands(slashCommands(editor), 'web')[0]?.id).toBe('web');
    slash(editor, queries, 'web');
    await vi.waitFor(() => expect(blocks(editor)).toContain('webEmbed'));
    expect(askEmbedUrl).toHaveBeenCalledWith('web');
    expect(editor.state.doc.firstChild?.attrs).toEqual({
      url: 'https://thomas.itch.io/labyrinth',
      height: 480,
    });
  });

  it('adds nothing for /web when the address is not a web page', async () => {
    const askEmbedUrl = vi.fn(async () => 'file:///etc/passwd');
    const { editor, queries } = setup({ askEmbedUrl });
    slash(editor, queries, 'web');
    await vi.waitFor(() => expect(askEmbedUrl).toHaveBeenCalled());
    await Promise.resolve();
    expect(blocks(editor)).toEqual(['paragraph']);
  });
});

describe('/artifact', () => {
  const ID = '3f0c5a52-8d0e-4c41-9d55-2b1b0c7d9e10';

  it('embeds the artifact the user picks where /artifact was typed', async () => {
    let pick: (chosen: { id: string; title: string }) => void = () => {};
    const chooseArtifact = vi.fn(
      () => new Promise<{ id: string; title: string }>((r) => (pick = r)),
    );
    const { editor, queries } = setup({ chooseArtifact });
    type(editor, 'Above');
    editor.commands.enter();
    expect(slash(editor, queries, 'artif')).toBe(true);
    // Typing elsewhere while the picker is open moves nothing.
    editor.commands.insertContentAt(1, 'Still ');
    pick({ id: ID, title: 'Damage calculator' });
    await vi.waitFor(() => expect(blocks(editor)).toContain('artifactEmbed'));
    expect(blocks(editor)).toEqual(['paragraph', 'artifactEmbed', 'paragraph']);
    expect(editor.state.doc.firstChild?.textContent).toBe('Still Above');
    expect(editor.state.doc.child(1).attrs).toEqual({
      artifactId: ID,
      title: 'Damage calculator',
    });
  });

  it('adds nothing when the user cancels the picker', async () => {
    const chooseArtifact = vi.fn(async () => undefined);
    const { editor, queries } = setup({ chooseArtifact });
    slash(editor, queries, 'artifact');
    await vi.waitFor(() => expect(chooseArtifact).toHaveBeenCalled());
    await Promise.resolve();
    expect(blocks(editor)).toEqual(['paragraph']);
    expect(editor.getText()).toBe('');
  });
});

describe('/archived', () => {
  const ID = '6d1f0b8e-4a5c-4b7e-9f21-0c3e8d7a5b64';

  it('puts the picked image back where /archived was typed', async () => {
    const chooseArchivedFile = vi.fn(async () => ({
      src: fileUrl(ID),
      type: 'image/png',
      size: 120,
      name: 'Archived image.png',
    }));
    const { editor, queries } = setup({ chooseArchivedFile });
    type(editor, 'Above');
    editor.commands.enter();
    expect(slash(editor, queries, 'archived')).toBe(true);
    await vi.waitFor(() => expect(blocks(editor)).toContain('image'));
    expect(blocks(editor)).toEqual(['paragraph', 'image', 'paragraph']);
    expect(editor.state.doc.child(1).attrs.src).toBe(fileUrl(ID));
  });

  it('puts any other file back as a file block', async () => {
    const chosen = {
      src: fileUrl(ID),
      type: 'application/pdf',
      size: 2048,
      name: 'Archived file.pdf',
    };
    const { editor, queries } = setup({
      chooseArchivedFile: async () => chosen,
    });
    slash(editor, queries, 'archived');
    await vi.waitFor(() => expect(blocks(editor)).toContain(FILE_NODE));
    expect(editor.state.doc.child(0).attrs).toEqual(chosen);
  });
});

describe('embedFor', () => {
  it('reads videos and web links, and nothing else', () => {
    expect(embedFor(' https://youtu.be/dQw4w9WgXcQ ')).toMatchObject({
      kind: 'video',
    });
    expect(embedFor('https://example.com')).toEqual({
      kind: 'link',
      url: 'https://example.com/',
    });
    expect(embedFor('file:///etc/passwd')).toBeUndefined();
    expect(embedFor('two words')).toBeUndefined();
    expect(embedFor('')).toBeUndefined();
  });
});
