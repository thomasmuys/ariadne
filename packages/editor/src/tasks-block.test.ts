// @vitest-environment happy-dom
import {
  ALL_TASKS_BLOCK,
  TASKS_BLOCK_NODE,
  type TasksBlockFilter,
} from '@ariadne/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  createPageEditor,
  matchSlashCommands,
  runSlashCommand,
  slashCommands,
  type Editor,
  type SuggestQuery,
  type TasksBlocks,
} from './index.ts';

const EPIC = '6f1d1f8e-2a4b-4c3d-9e8f-0a1b2c3d4e5f';
const editors: Editor[] = [];
afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
});

/** A stand-in for the app: records what each block was asked to draw. */
function fakeBlocks(defaults: TasksBlockFilter) {
  const drawn: TasksBlockFilter[] = [];
  const setters: ((filter: TasksBlockFilter) => void)[] = [];
  let destroyed = 0;
  const blocks: TasksBlocks = {
    mount(dom, filter, setFilter) {
      dom.append(document.createElement('select'));
      drawn.push(filter);
      setters.push(setFilter);
      return {
        update: (next) => drawn.push(next),
        destroy: () => (destroyed += 1),
      };
    },
    defaults: () => defaults,
  };
  return { blocks, drawn, setters, destroyed: () => destroyed };
}

function setup(blocks: TasksBlocks | undefined, doc = new Y.Doc()) {
  const queries: (SuggestQuery | undefined)[] = [];
  const element = document.createElement('div');
  document.body.append(element);
  const editor = createPageEditor({
    element,
    doc,
    slashMenu: { onQuery: (q) => queries.push(q), onKey: () => false },
    ...(blocks ? { tasksBlocks: blocks } : {}),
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

const OPEN_IN_EPIC: TasksBlockFilter = {
  ...ALL_TASKS_BLOCK,
  status: 'open',
  epic: EPIC,
};

describe('tasks block', () => {
  it('is made from /tasks with the app’s filter, and typing goes on below it', () => {
    const fake = fakeBlocks(OPEN_IN_EPIC);
    const { editor, queries } = setup(fake.blocks);
    typeText(editor, '/tasks');
    const open = queries.at(-1)!;
    const [first] = matchSlashCommands(slashCommands(editor), open.query);
    expect(first?.id).toBe('tasks');
    expect(runSlashCommand(editor, open.range, 'tasks')).toBe(true);
    typeText(editor, 'After');
    expect(editor.getJSON().content).toEqual([
      { type: TASKS_BLOCK_NODE, attrs: OPEN_IN_EPIC },
      { type: 'paragraph', content: [{ type: 'text', text: 'After' }] },
    ]);
    expect(fake.drawn).toEqual([OPEN_IN_EPIC]);
  });

  it('keeps its filter in the page, where the app changes it', () => {
    const fake = fakeBlocks(ALL_TASKS_BLOCK);
    const doc = new Y.Doc();
    const { editor } = setup(fake.blocks, doc);
    editor.commands.setContent({
      type: 'doc',
      content: [{ type: TASKS_BLOCK_NODE, attrs: ALL_TASKS_BLOCK }],
    });
    fake.setters.at(-1)!({ ...ALL_TASKS_BLOCK, layout: 'board' });
    expect(fake.drawn.at(-1)).toEqual({ ...ALL_TASKS_BLOCK, layout: 'board' });
    // Another window opening the same page sees the new filter.
    const other = setup(fakeBlocks(ALL_TASKS_BLOCK).blocks, doc).editor;
    expect(other.getJSON().content?.[0]?.attrs).toMatchObject({
      layout: 'board',
    });
  });

  it('ignores a filter change once the page can’t be edited', () => {
    const fake = fakeBlocks(ALL_TASKS_BLOCK);
    const { editor } = setup(fake.blocks);
    editor.commands.setContent({
      type: 'doc',
      content: [{ type: TASKS_BLOCK_NODE, attrs: ALL_TASKS_BLOCK }],
    });
    editor.setEditable(false);
    fake.setters.at(-1)!({ ...ALL_TASKS_BLOCK, status: 'done' });
    expect(editor.getJSON().content?.[0]?.attrs).toEqual(ALL_TASKS_BLOCK);
  });

  it('lets the app’s controls keep their events, and lets go when removed', () => {
    const fake = fakeBlocks(ALL_TASKS_BLOCK);
    const { editor, element } = setup(fake.blocks);
    editor.commands.setContent({
      type: 'doc',
      content: [{ type: TASKS_BLOCK_NODE, attrs: ALL_TASKS_BLOCK }],
    });
    expect(element.querySelector('.tasks-block select')).not.toBeNull();
    editor.commands.setContent('<p>gone</p>');
    expect(fake.destroyed()).toBe(1);
  });

  it('reads stored filters leniently and shows its name without the app', () => {
    const { editor, element } = setup(undefined);
    editor.commands.setContent(
      `<div data-tasks-block="ariadne:tasks?layout=board&status=bogus&epic=${EPIC}"></div>`,
    );
    expect(editor.getJSON().content?.[0]).toEqual({
      type: TASKS_BLOCK_NODE,
      attrs: { ...ALL_TASKS_BLOCK, layout: 'board', epic: EPIC },
    });
    expect(element.querySelector('.tasks-block')?.textContent).toBe(
      'Task board',
    );
    expect(editor.getText().trim()).toBe('[Task board]');
    expect(slashCommands(editor).map((c) => c.id)).not.toContain('tasks');
  });
});
