// @vitest-environment happy-dom
import { Editor } from '@tiptap/core';
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import StarterKit from '@tiptap/starter-kit';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SuggestQuery } from './suggest.ts';
import type { DrawIcon } from './editor-options.ts';
import {
  dismissTaskMenu,
  findTaskQuery,
  followRange,
  insertTaskMention,
  refreshTaskMentions,
  replaceSelectionWithTask,
  selectedTitle,
  TaskMention,
  TaskMentionSuggest,
  taskMenuOpen,
  type TaskChipInfo,
} from './task-mention.ts';

const A = '0b7c3a2e-8f6d-4c1a-9e5b-2d4f6a8c0e1f';
const B = '1c8d4b3f-9a7e-4d2b-8f6c-3e5a7b9d1f20';

const editors: Editor[] = [];
afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
});

function setup(tasks: TaskChipInfo[], drawIcon?: DrawIcon) {
  const queries: (SuggestQuery | undefined)[] = [];
  const openTask = vi.fn();
  const element = document.createElement('div');
  document.body.append(element);
  const editor = new Editor({
    element,
    extensions: [
      StarterKit,
      TaskMention.configure({
        task: (id) => tasks.find((t) => t.id === id),
        taskByKey: (key) => tasks.find((t) => t.key === key),
        openTask,
        ...(drawIcon ? { drawIcon } : {}),
      }),
      TaskMentionSuggest.configure({
        menu: { onQuery: (q) => queries.push(q), onKey: () => false },
      }),
    ],
  });
  editors.push(editor);
  return { editor, queries, openTask, element };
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

const ship: TaskChipInfo = {
  id: A,
  key: 'T-12',
  title: 'Ship the beta',
  status: 'todo',
};

describe('findTaskQuery', () => {
  it('finds /task and the text after it', () => {
    expect(findTaskQuery('do /task fix', 20)).toEqual({
      query: 'fix',
      range: { from: 11, to: 20 },
    });
    expect(findTaskQuery('/task', 6)).toEqual({
      query: '',
      range: { from: 1, to: 6 },
    });
    expect(findTaskQuery('/task ', 7)?.query).toBe('');
  });

  it('ignores /task inside words, longer commands and chips', () => {
    expect(findTaskQuery('a/task', 7)).toBeUndefined();
    expect(findTaskQuery('/tasks', 7)).toBeUndefined();
    expect(findTaskQuery('/task a￼b', 10)).toBeUndefined();
    expect(findTaskQuery(`/task ${'x'.repeat(200)}`, 300)).toBeUndefined();
  });
});

describe('TaskMention', () => {
  it('shows the task’s current key, title and status, and updates', () => {
    const tasks = [{ ...ship }];
    const { editor, element } = setup(tasks);
    insertTaskMention(editor, { from: 1, to: 1 }, ship);
    const chip = element.querySelector<HTMLElement>('.task-mention')!;
    expect(chip.textContent).toBe('○T-12Ship the beta');
    expect(chip.dataset.status).toBe('todo');
    expect(chip.getAttribute('aria-label')).toBe('T-12 Ship the beta, To do');

    tasks[0] = { ...ship, title: 'Ship v1', status: 'done' };
    refreshTaskMentions(editor);
    expect(chip.dataset.status).toBe('done');
    expect(chip.textContent).toBe('✓T-12Ship v1');
    expect(editor.getText()).toBe('T-12 Ship v1 ');

    tasks.pop();
    refreshTaskMentions(editor);
    expect(chip.classList.contains('missing')).toBe(true);
    // A deleted task keeps the key and title it was mentioned with.
    expect(chip.textContent).toBe('×T-12Ship the beta');
  });

  it("draws the app's icon for each status when it is given one", () => {
    const tasks = [{ ...ship }];
    const drawIcon = vi.fn((name: string) => {
      const glyph = document.createElement('i');
      glyph.dataset.icon = name;
      return glyph;
    });
    const { editor, element } = setup(tasks, drawIcon);
    insertTaskMention(editor, { from: 1, to: 1 }, ship);
    const chip = element.querySelector<HTMLElement>('.task-mention')!;
    const glyph = () =>
      chip.querySelector<HTMLElement>('.task-mention-status [data-icon]');
    expect(glyph()?.dataset.icon).toBe('statusTodo');
    expect(chip.textContent).toBe('T-12Ship the beta');
    tasks[0] = { ...ship, status: 'doing' };
    refreshTaskMentions(editor);
    expect(glyph()?.dataset.icon).toBe('statusDoing');
    // Drawing the same status again keeps the icon it has.
    const calls = drawIcon.mock.calls.length;
    refreshTaskMentions(editor);
    expect(drawIcon.mock.calls.length).toBe(calls);
    tasks.pop();
    refreshTaskMentions(editor);
    expect(glyph()?.dataset.icon).toBe('close');
  });

  it('opens the task on click and with Enter, but not a deleted one', () => {
    const { editor, element, openTask } = setup([ship]);
    insertTaskMention(editor, { from: 1, to: 1 }, ship);
    insertTaskMention(editor, { from: 1, to: 1 }, { ...ship, id: B });
    const chips = element.querySelectorAll<HTMLElement>('.task-mention');
    chips[1]!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    chips[0]!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(openTask.mock.calls).toEqual([[A]]);

    editor.view.dispatch(
      editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, 3)),
    );
    editor.commands.keyboardShortcut('Enter');
    expect(openTask.mock.calls).toEqual([[A], [A]]);
  });

  it('turns a typed key into a chip when the task exists', () => {
    const { editor, element } = setup([ship]);
    type(editor, 'Do T-12 then T-99 and (T-12).');
    const chips = element.querySelectorAll('.task-mention');
    expect(chips).toHaveLength(2);
    expect(editor.getText()).toBe(
      'Do T-12 Ship the beta then T-99 and (T-12 Ship the beta).',
    );
    // Backspace right after takes the chip back to the typed key.
    editor.commands.setContent('<p></p>');
    type(editor, 'T-12 ');
    expect(editor.commands.undoInputRule()).toBe(true);
    expect(editor.getText()).toBe('T-12 ');
    // Not inside a word or a longer key.
    editor.commands.setContent('<p></p>');
    type(editor, 'XT-12 T-123 ');
    expect(element.querySelectorAll('.task-mention')).toHaveLength(0);
  });

  it('copies and pastes as a chip', () => {
    const { editor } = setup([ship]);
    insertTaskMention(editor, { from: 1, to: 1 }, ship);
    const html = editor.getHTML();
    expect(html).toContain(`data-task-mention="${A}"`);
    expect(html).toContain('T-12 Ship the beta');
    editor.commands.setContent(html);
    expect(editor.getJSON().content?.[0]?.content?.[0]).toEqual({
      type: 'taskMention',
      attrs: { taskId: A, key: 'T-12', title: 'Ship the beta' },
    });
  });
});

describe('/task menu', () => {
  it('opens on /task, follows the query and closes on Escape', () => {
    const { editor, queries } = setup([ship]);
    type(editor, 'see /task sh');
    expect(queries.at(-1)).toMatchObject({
      query: 'sh',
      range: { from: 5, to: 13 },
    });
    expect(taskMenuOpen(editor)).toBe(true);
    dismissTaskMenu(editor);
    expect(taskMenuOpen(editor)).toBe(false);
    expect(queries.at(-1)).toBeUndefined();
    type(editor, 'i');
    expect(taskMenuOpen(editor)).toBe(false);
  });
});

describe('making a task from a selection', () => {
  it('reads the selection as one line', () => {
    const { editor } = setup([]);
    editor.commands.setContent('<p>Fix  the</p><p>login bug</p>');
    expect(selectedTitle(editor)).toBeUndefined();
    editor.commands.setTextSelection({ from: 1, to: 19 });
    expect(selectedTitle(editor)).toBe('Fix the login bug');
  });

  it('replaces the selected text, or adds the chip after it', () => {
    const task = { ...ship, title: 'login bug' };
    const { editor } = setup([task]);
    editor.commands.setContent('<p>Fix the login bug now</p>');
    replaceSelectionWithTask(
      editor,
      { from: 9, to: 18, text: 'login bug' },
      task,
    );
    expect(editor.getText()).toBe('Fix the T-12 login bug now');

    // The text changed meanwhile: keep it and add the chip at the cursor.
    editor.commands.setContent('<p>Fix the login bug now</p>');
    editor.view.dispatch(
      editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 4)),
    );
    replaceSelectionWithTask(
      editor,
      { from: 9, to: 18, text: 'other text' },
      task,
    );
    expect(editor.getText()).toBe('Fix T-12 login bug the login bug now');
  });

  it('keeps spaces around the text and never drops other chips', () => {
    const task = { ...ship, title: 'login bug' };
    const { editor } = setup([task, { ...ship, id: B }]);
    editor.commands.setContent('<p>Fix the login bug now</p>');
    // " login bug " with its spaces.
    replaceSelectionWithTask(
      editor,
      { from: 8, to: 19, text: 'login bug' },
      task,
    );
    expect(editor.getText()).toBe('Fix the T-12 login bug now');

    // A selection holding another chip keeps it; the new chip goes after.
    editor.commands.setContent('<p>Fix login bug now</p>');
    insertTaskMention(editor, { from: 5, to: 5 }, { ...ship, id: B });
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    replaceSelectionWithTask(
      editor,
      { from: 5, to: 17, text: 'T-12 Ship the beta login bug' },
      task,
    );
    const chips: unknown[] = [];
    editor.state.doc.descendants((node) => {
      if (node.type.name === 'taskMention') chips.push(node.attrs.taskId);
    });
    expect(chips).toEqual([B, A]);
  });

  it('shows stored text, not "deleted", until tasks have loaded', () => {
    let ready = false;
    const element = document.createElement('div');
    document.body.append(element);
    const editor = new Editor({
      element,
      extensions: [
        StarterKit,
        TaskMention.configure({ tasksReady: () => ready }),
      ],
    });
    editors.push(editor);
    insertTaskMention(editor, { from: 1, to: 1 }, ship);
    const chip = element.querySelector<HTMLElement>('.task-mention')!;
    expect(chip.classList.contains('missing')).toBe(false);
    expect(chip.textContent).toBe('○T-12Ship the beta');
    ready = true;
    refreshTaskMentions(editor);
    expect(chip.classList.contains('missing')).toBe(true);
  });
});

describe('followRange', () => {
  it('moves the range with edits made meanwhile', () => {
    const { editor } = setup([]);
    editor.commands.setContent('<p>Fix the login bug</p>');
    const range = followRange(editor, { from: 9, to: 18 });
    editor.commands.insertContentAt(1, 'Please ');
    const moved = range.stop();
    expect(editor.state.doc.textBetween(moved.from, moved.to)).toBe(
      'login bug',
    );
    // Stopped: later edits no longer count.
    editor.commands.insertContentAt(1, 'x');
    expect(range.stop()).toEqual(moved);
  });
});
