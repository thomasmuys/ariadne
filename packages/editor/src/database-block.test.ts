// @vitest-environment happy-dom
import {
  DATABASE_BLOCK_NODE,
  EMPTY_DATABASE_BLOCK,
  type DatabaseBlockAttrs,
} from '@ariadne/contracts';
import { NodeSelection } from '@tiptap/pm/state';
import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  createPageEditor,
  matchSlashCommands,
  runSlashCommand,
  slashCommands,
  type DatabaseBlockActions,
  type DatabaseBlocks,
  type Editor,
  type SuggestQuery,
} from './index.ts';

const DB = '6f1d1f8e-2a4b-4c3d-9e8f-0a1b2c3d4e5f';
const VIEW = '0b9c8d7e-6f5a-4b3c-8d2e-1f0a9b8c7d6e';
const INLINE: DatabaseBlockAttrs = { databaseId: DB, viewId: '' };

const editors: Editor[] = [];
afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
});

/** A stand-in for the app: records what each block was asked to draw. */
function fakeBlocks(made: DatabaseBlockAttrs | null = INLINE) {
  const drawn: DatabaseBlockAttrs[] = [];
  const actions: DatabaseBlockActions[] = [];
  let focused = 0;
  let destroyed = 0;
  const blocks: DatabaseBlocks = {
    mount(dom, attrs, given) {
      dom.append(document.createElement('button'));
      drawn.push(attrs);
      actions.push(given);
      return {
        update: (next) => drawn.push(next),
        focus: () => (focused += 1),
        destroy: () => (destroyed += 1),
      };
    },
    createInline: () => Promise.resolve(made ?? undefined),
  };
  return {
    blocks,
    drawn,
    actions,
    focused: () => focused,
    destroyed: () => destroyed,
  };
}

function setup(blocks: DatabaseBlocks | undefined, doc = new Y.Doc()) {
  const queries: (SuggestQuery | undefined)[] = [];
  const element = document.createElement('div');
  document.body.append(element);
  const editor = createPageEditor({
    element,
    doc,
    slashMenu: { onQuery: (q) => queries.push(q), onKey: () => false },
    ...(blocks ? { databaseBlocks: blocks } : {}),
  });
  editors.push(editor);
  return { editor, queries, element };
}

function typeText(editor: Editor, text: string): void {
  for (const char of text) {
    const { from, to } = editor.state.selection;
    const view = editor.view;
    const handled = view.someProp('handleTextInput', (f) =>
      f(view, from, to, char, () => view.state.tr.insertText(char, from, to)),
    );
    if (!handled) view.dispatch(view.state.tr.insertText(char, from, to));
  }
}

const withBlock = (editor: Editor, attrs: DatabaseBlockAttrs) =>
  editor.commands.setContent({
    type: 'doc',
    content: [
      { type: DATABASE_BLOCK_NODE, attrs },
      { type: 'paragraph', content: [{ type: 'text', text: 'After' }] },
    ],
  });

describe('database block', () => {
  it('is made from /database with the database the app made', async () => {
    const fake = fakeBlocks();
    const { editor, queries } = setup(fake.blocks);
    typeText(editor, 'Before');
    editor.commands.splitBlock();
    typeText(editor, '/database');
    const open = queries.at(-1)!;
    const [first] = matchSlashCommands(slashCommands(editor), open.query);
    expect(first?.id).toBe('database');
    expect(runSlashCommand(editor, open.range, 'database')).toBe(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(editor.getJSON().content?.slice(0, 2)).toEqual([
      { type: 'paragraph', content: [{ type: 'text', text: 'Before' }] },
      { type: DATABASE_BLOCK_NODE, attrs: INLINE },
    ]);
    expect(fake.drawn).toEqual([INLINE]);
  });

  it('leaves the page as it was when no database could be made', async () => {
    const fake = fakeBlocks(null);
    const { editor, queries } = setup(fake.blocks);
    typeText(editor, '/database');
    runSlashCommand(editor, queries.at(-1)!.range, 'database');
    await Promise.resolve();
    expect(editor.getJSON().content).toEqual([{ type: 'paragraph' }]);
  });

  it('makes an empty linked view from /linked, which the app fills in', () => {
    const fake = fakeBlocks();
    const { editor, queries } = setup(fake.blocks);
    typeText(editor, '/linked');
    const open = queries.at(-1)!;
    const [first] = matchSlashCommands(slashCommands(editor), open.query);
    expect(first?.id).toBe('linkedView');
    expect(runSlashCommand(editor, open.range, 'linkedView')).toBe(true);
    expect(fake.drawn).toEqual([EMPTY_DATABASE_BLOCK]);
    fake.actions.at(-1)!.setAttrs({ databaseId: DB, viewId: VIEW });
    expect(fake.drawn.at(-1)).toEqual({ databaseId: DB, viewId: VIEW });
    expect(editor.getJSON().content?.[0]).toEqual({
      type: DATABASE_BLOCK_NODE,
      attrs: { databaseId: DB, viewId: VIEW },
    });
  });

  it('draws again only when what it shows changed', () => {
    const fake = fakeBlocks();
    const { editor } = setup(fake.blocks);
    withBlock(editor, INLINE);
    editor.commands.insertContentAt(editor.state.doc.content.size - 1, 'more');
    expect(fake.drawn).toEqual([INLINE]);
  });

  it('turns into a link to its database', () => {
    const fake = fakeBlocks();
    const { editor } = setup(fake.blocks);
    withBlock(editor, INLINE);
    fake.actions.at(-1)!.becomePageLink(DB);
    expect(editor.getJSON().content?.[0]).toMatchObject({
      type: 'paragraph',
      content: [{ type: 'pageLink', attrs: { pageId: DB } }],
    });
    expect(fake.destroyed()).toBe(1);
  });

  it('can be taken out of the page, keeping the text around it', () => {
    const fake = fakeBlocks();
    const { editor } = setup(fake.blocks);
    withBlock(editor, INLINE);
    fake.actions.at(-1)!.remove();
    expect(editor.getJSON().content).toEqual([
      { type: 'paragraph', content: [{ type: 'text', text: 'After' }] },
    ]);
  });

  it('changes nothing once the page can’t be edited', () => {
    const fake = fakeBlocks();
    const { editor } = setup(fake.blocks);
    withBlock(editor, INLINE);
    editor.setEditable(false);
    const actions = fake.actions.at(-1)!;
    expect(actions.editable()).toBe(false);
    actions.setAttrs({ databaseId: DB, viewId: VIEW });
    actions.remove();
    expect(editor.getJSON().content?.[0]).toEqual({
      type: DATABASE_BLOCK_NODE,
      attrs: INLINE,
    });
  });

  it('leaves to the page selected, and Enter steps back in', () => {
    const fake = fakeBlocks();
    const { editor } = setup(fake.blocks);
    withBlock(editor, INLINE);
    fake.actions.at(-1)!.leave();
    expect(editor.state.selection).toBeInstanceOf(NodeSelection);
    editor.view.someProp('handleKeyDown', (f) =>
      f(editor.view, new KeyboardEvent('keydown', { key: 'Enter' })),
    );
    expect(fake.focused()).toBe(1);
    expect(editor.getJSON().content).toHaveLength(2);
  });

  it('reads stored blocks and shows its name without the app', () => {
    const { editor, element } = setup(undefined);
    editor.commands.setContent(
      `<div data-database-block="ariadne:database?id=${DB}&view=${VIEW}"></div>`,
    );
    expect(editor.getJSON().content?.[0]).toEqual({
      type: DATABASE_BLOCK_NODE,
      attrs: { databaseId: DB, viewId: VIEW },
    });
    expect(element.querySelector('.database-block')?.textContent).toBe(
      'Database',
    );
    const offered = slashCommands(editor).map((c) => c.id);
    expect(offered).not.toContain('database');
    expect(offered).not.toContain('linkedView');
  });
});
