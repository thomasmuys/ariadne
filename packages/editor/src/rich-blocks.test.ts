// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  createPageEditor,
  matchSlashCommands,
  runSlashCommand,
  slashCommands,
  tableAt,
  type Editor,
  type SuggestQuery,
} from './index.ts';

const editors: Editor[] = [];
afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

function setup() {
  const queries: (SuggestQuery | undefined)[] = [];
  const element = document.createElement('div');
  document.body.append(element);
  const editor = createPageEditor({
    element,
    doc: new Y.Doc(),
    slashMenu: { onQuery: (q) => queries.push(q), onKey: () => false },
  });
  editors.push(editor);
  return { editor, element, queries };
}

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

interface Json {
  type?: string;
  content?: Json[];
}

const tableShape = (editor: Editor) => {
  const content = editor.getJSON().content as Json[] | undefined;
  const table = content?.find((n) => n.type === 'table');
  return table?.content?.map((row) => row.content?.map((cell) => cell.type));
};

const click = (element: Element | null | undefined) => {
  if (!element) throw new Error('nothing to click');
  (element as HTMLElement).click();
};

describe('tables', () => {
  it('come from the slash menu with a header row, cursor in the first cell', () => {
    const { editor, queries } = setup();
    expect(slash(editor, queries, 'table')).toBe(true);
    expect(tableShape(editor)).toEqual([
      ['tableHeader', 'tableHeader', 'tableHeader'],
      ['tableCell', 'tableCell', 'tableCell'],
      ['tableCell', 'tableCell', 'tableCell'],
    ]);
    type(editor, 'Stat');
    expect(editor.state.selection.$from.parent.textContent).toBe('Stat');
    expect(editor.getText()).not.toContain('/table');
  });

  it('hold only text: other blocks from the slash menu stay out of cells', () => {
    const { editor, queries } = setup();
    slash(editor, queries, 'table');
    for (const query of ['table', 'callout', 'h1', 'bul', 'toggle', 'code']) {
      expect(slash(editor, queries, query)).toBe(false);
      expect(editor.getText()).toContain(`/${query}`);
      editor.commands.deleteRange({
        from: editor.state.selection.from - query.length - 1,
        to: editor.state.selection.from,
      });
    }
    expect(tableShape(editor)).toHaveLength(3);
  });

  it('add and remove rows and columns from the keyboard', () => {
    const { editor, element, queries } = setup();
    slash(editor, queries, 'table');
    const key = (combo: string) =>
      editor.view.someProp('handleKeyDown', (f) =>
        f(
          editor.view,
          new KeyboardEvent('keydown', {
            key: combo.split('-').at(-1)!,
            ctrlKey: true,
            altKey: true,
            shiftKey: combo.includes('Shift'),
          }),
        ),
      );
    key('ArrowDown');
    key('ArrowRight');
    expect(tableShape(editor)).toHaveLength(4);
    expect(tableShape(editor)![0]).toHaveLength(4);
    key('Shift-Backspace');
    expect(tableShape(editor)![0]).toHaveLength(3);
    const button = element.querySelector('[data-action="rowBelow"]')!;
    expect(button.getAttribute('aria-keyshortcuts')).toBe(
      'Control-Alt-ArrowDown',
    );
    expect(button.getAttribute('title')).toContain('Ctrl+Alt+↓');
  });

  it('hide the toolbar while the table is folded away in a toggle', () => {
    const { editor, element, queries } = setup();
    slash(editor, queries, 'toggle');
    type(editor, 'Stats');
    editor.commands.setTextSelection(
      editor.state.doc.firstChild!.firstChild!.nodeSize + 3,
    );
    slash(editor, queries, 'table');
    const bar = element.querySelector<HTMLElement>('.table-tools')!;
    expect(bar.hidden).toBe(false);
    click(element.querySelector('[data-type="details"] > button'));
    type(editor, 'x');
    expect(bar.hidden).toBe(true);
  });

  it('show a toolbar only while the cursor is in one, which adds and removes rows and columns', () => {
    const { editor, element, queries } = setup();
    type(editor, 'Intro');
    const bar = element.querySelector<HTMLElement>('.table-tools')!;
    expect(bar.hidden).toBe(true);
    editor.commands.splitBlock();
    slash(editor, queries, 'table');
    expect(tableAt(editor.state)).toBeDefined();
    expect(bar.hidden).toBe(false);
    expect(bar.getAttribute('role')).toBe('toolbar');

    const button = (id: string) => bar.querySelector(`[data-action="${id}"]`);
    click(button('rowBelow'));
    click(button('columnRight'));
    expect(tableShape(editor)).toHaveLength(4);
    expect(tableShape(editor)![1]).toHaveLength(4);
    click(button('deleteColumn'));
    // The cursor is in the header row, so that is the one deleted.
    click(button('deleteRow'));
    expect(tableShape(editor)).toHaveLength(3);
    expect(tableShape(editor)![0]).toEqual([
      'tableCell',
      'tableCell',
      'tableCell',
    ]);
    click(button('headerRow'));
    expect(tableShape(editor)![0]![0]).toBe('tableHeader');

    editor.commands.setTextSelection(2);
    expect(bar.hidden).toBe(true);
  });

  it('can be deleted from the toolbar', () => {
    const { editor, element, queries } = setup();
    slash(editor, queries, 'table');
    click(element.querySelector('[data-action="deleteTable"]'));
    expect(tableShape(editor)).toBeUndefined();
  });
});

describe('callouts', () => {
  it('wrap the line in a note, and the icon changes the kind', () => {
    const { editor, element, queries } = setup();
    type(editor, 'Careful');
    editor.commands.splitBlock();
    expect(slash(editor, queries, 'callout')).toBe(true);
    type(editor, 'Mind the gap');
    const json = editor.getJSON().content!;
    expect(json[1]).toMatchObject({
      type: 'callout',
      attrs: { kind: 'note' },
      content: [{ type: 'paragraph', content: [{ text: 'Mind the gap' }] }],
    });
    const icon = element.querySelector<HTMLButtonElement>('.callout-icon')!;
    expect(icon.textContent).toBe('ℹ️');
    expect(icon.getAttribute('aria-label')).toContain('Note');
    click(icon);
    click(icon);
    click(icon);
    expect(editor.getJSON().content![1]!.attrs!.kind).toBe('warning');
    expect(icon.textContent).toBe('⚠️');
    // The cursor stays where the user was typing.
    expect(editor.state.selection.$from.parent.textContent).toBe(
      'Mind the gap',
    );
  });

  it('are found by note and warning', () => {
    const { editor } = setup();
    for (const word of ['warning', 'note', 'callout']) {
      expect(matchSlashCommands(slashCommands(editor), word)[0]?.id).toBe(
        'callout',
      );
    }
  });
});

describe('toggles', () => {
  it('come open from the slash menu, so the summary and content can be typed', () => {
    const { editor, element, queries } = setup();
    expect(slash(editor, queries, 'toggle')).toBe(true);
    type(editor, 'Balance numbers');
    const details = element.querySelector('[data-type="details"]')!;
    expect(details.classList.contains('is-open')).toBe(true);
    const content = details.querySelector('[data-type="detailsContent"]')!;
    expect(content.hasAttribute('hidden')).toBe(false);
    expect(editor.getJSON().content![0]).toMatchObject({
      type: 'details',
      content: [
        { type: 'detailsSummary', content: [{ text: 'Balance numbers' }] },
        { type: 'detailsContent' },
      ],
    });

    // The arrow folds it.
    const button = details.querySelector<HTMLButtonElement>(':scope > button')!;
    expect(button.getAttribute('aria-expanded')).toBe('true');
    click(button);
    expect(content.hasAttribute('hidden')).toBe(true);
    expect(button.getAttribute('aria-expanded')).toBe('false');
  });
});

describe('code blocks', () => {
  it('highlight code and keep the language picked', () => {
    const { editor, element, queries } = setup();
    slash(editor, queries, 'code');
    type(editor, 'const answer = 42;');
    const picker = element.querySelector<HTMLSelectElement>('.code-language')!;
    expect(picker.value).toBe('');
    picker.value = 'typescript';
    picker.dispatchEvent(new Event('change'));
    expect(editor.getJSON().content![0]).toMatchObject({
      type: 'codeBlock',
      attrs: { language: 'typescript' },
    });
    expect(element.querySelector('code .hljs-keyword')?.textContent).toBe(
      'const',
    );
    picker.value = '';
    picker.dispatchEvent(new Event('change'));
    expect(editor.getJSON().content![0]!.attrs!.language).toBeNull();
  });

  it('show a language the picker does not list', () => {
    const { editor, element } = setup();
    editor.commands.setContent({
      type: 'doc',
      content: [
        {
          type: 'codeBlock',
          attrs: { language: 'hlsl' },
          content: [{ type: 'text', text: 'float4 x;' }],
        },
      ],
    });
    const picker = element.querySelector<HTMLSelectElement>('.code-language')!;
    expect(picker.value).toBe('hlsl');
  });
});
