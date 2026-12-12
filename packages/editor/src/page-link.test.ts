// @vitest-environment happy-dom
import { Editor, getSchema } from '@tiptap/core';
import { Slice } from '@tiptap/pm/model';
import { createPageEditor } from './index.ts';
import { NodeSelection } from '@tiptap/pm/state';
import StarterKit from '@tiptap/starter-kit';
import {
  prosemirrorJSONToYXmlFragment,
  yXmlFragmentToProseMirrorRootNode,
} from '@tiptap/y-tiptap';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import {
  dismissLinkMenu,
  findLinkQuery,
  insertPageLink,
  linkMenuOpen,
  PageLink,
  PageLinkSuggest,
  refreshPageLinks,
  type LinkQuery,
} from './page-link.ts';

const A = '0b7c3a2e-8f6d-4c1a-9e5b-2d4f6a8c0e1f';
const B = '1c8d4b3f-9a7e-4d2b-8f6c-3e5a7b9d1f20';

const editors: Editor[] = [];
afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
});

function setup(
  titles: Record<string, string>,
  icons: Record<string, string> = {},
) {
  const queries: (LinkQuery | undefined)[] = [];
  const onKey = vi.fn(() => false);
  const openPage = vi.fn();
  const element = document.createElement('div');
  document.body.append(element);
  const editor = new Editor({
    element,
    extensions: [
      StarterKit,
      PageLink.configure({
        titleOf: (id) => titles[id],
        iconOf: (id) => icons[id] ?? '',
        open: openPage,
      }),
      PageLinkSuggest.configure({
        menu: { onQuery: (q) => queries.push(q), onKey },
      }),
    ],
  });
  editors.push(editor);
  return { editor, queries, onKey, openPage, element };
}

const chip = (id: string, title = 'Old') => ({
  type: 'doc',
  content: [
    {
      type: 'paragraph',
      content: [
        { type: 'text', text: 'See ' },
        { type: 'pageLink', attrs: { pageId: id, title } },
      ],
    },
  ],
});

describe('findLinkQuery', () => {
  it('finds the text after [[ up to the cursor', () => {
    expect(findLinkQuery('see [[Gam', 20)).toEqual({
      query: 'Gam',
      range: { from: 15, to: 20 },
    });
    expect(findLinkQuery('[[', 3)?.query).toBe('');
  });

  it('ignores closed brackets, other lines and chips', () => {
    expect(findLinkQuery('[[done]] after', 10)).toBeUndefined();
    expect(findLinkQuery('[ [ no', 6)).toBeUndefined();
    expect(findLinkQuery('[[a￼b', 6)).toBeUndefined();
    expect(findLinkQuery(`[[${'x'.repeat(200)}`, 300)).toBeUndefined();
  });
});

describe('PageLink', () => {
  it('pastes the address from Copy link as a live chip only for a known page', () => {
    const element = document.createElement('div');
    const editor = createPageEditor({
      element,
      doc: new Y.Doc(),
      pageTitle: (id) => (id === A ? 'Game' : undefined),
    });
    editors.push(editor);
    const { view } = editor;
    const paste = (text: string) => {
      const data = new DataTransfer();
      data.setData('text/plain', text);
      return view.someProp('handlePaste', (handle) =>
        handle(view, { clipboardData: data } as ClipboardEvent, Slice.empty),
      );
    };
    expect(paste('ariadne:page/' + B)).toBeFalsy();
    expect(paste('ariadne:page/' + A)).toBe(true);
    expect(element.querySelector('[data-page-link]')?.textContent).toBe('Game');
  });

  it('shows the page’s current title and follows renames', () => {
    const titles: Record<string, string> = { [A]: 'Combat' };
    const { editor, element } = setup(titles);
    editor.commands.setContent(chip(A));
    const link = element.querySelector<HTMLElement>('.page-link')!;
    expect(link.textContent).toBe('Combat');
    titles[A] = 'Combat system';
    refreshPageLinks(editor);
    expect(link.textContent).toBe('Combat system');
    expect(editor.getText()).toBe('See Combat system');
  });

  it('marks the chip with the page’s icon, outside its title', () => {
    const icons: Record<string, string> = { [A]: '🎮' };
    const { editor, element } = setup({ [A]: 'Design doc' }, icons);
    editor.commands.setContent(chip(A));
    const link = element.querySelector<HTMLElement>('.page-link')!;
    expect(link.dataset.icon).toBe('🎮');
    expect(link.textContent).toBe('Design doc');
    expect(editor.getText()).toBe('See Design doc');
    icons[A] = '';
    refreshPageLinks(editor);
    expect(link.dataset.icon).toBeUndefined();
  });

  it('keeps the old title for a deleted page and does not open it', () => {
    const { editor, element, openPage } = setup({});
    editor.commands.setContent(chip(A, 'Gone page'));
    const link = element.querySelector<HTMLElement>('.page-link')!;
    expect(link.textContent).toBe('Gone page');
    expect(link.classList.contains('missing')).toBe(true);
    link.click();
    expect(openPage).not.toHaveBeenCalled();
  });

  it('opens on click, and on Enter when selected', () => {
    const { editor, element, openPage } = setup({ [A]: 'Combat' });
    editor.commands.setContent(chip(A));
    element.querySelector<HTMLElement>('.page-link')!.click();
    expect(openPage).toHaveBeenCalledWith(A);
    openPage.mockClear();
    const pos = 5; // after "See "
    editor.view.dispatch(
      editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, pos)),
    );
    const enter = new KeyboardEvent('keydown', { key: 'Enter' });
    editor.view.someProp('handleKeyDown', (f) => f(editor.view, enter));
    expect(openPage).toHaveBeenCalledWith(A);
  });

  it('round-trips through Yjs as an element the host can read', () => {
    const schema = getSchema([StarterKit, PageLink]);
    const doc = new Y.Doc();
    const fragment = doc.getXmlFragment('content');
    prosemirrorJSONToYXmlFragment(schema, chip(A, 'Combat'), fragment);
    const paragraph = fragment.get(0) as Y.XmlElement;
    const element = paragraph.get(1) as Y.XmlElement;
    expect(element.nodeName).toBe('pageLink');
    expect(element.getAttribute('pageId')).toBe(A);

    // The shape the host writes for agents loads in the editor.
    const written = new Y.Doc();
    const p = new Y.XmlElement('paragraph');
    const link = new Y.XmlElement('pageLink');
    link.setAttribute('pageId', B);
    link.setAttribute('title', 'Levels');
    p.insert(0, [new Y.XmlText('Go to '), link]);
    written.getXmlFragment('content').insert(0, [p]);
    const node = yXmlFragmentToProseMirrorRootNode(
      written.getXmlFragment('content'),
      schema,
    );
    node.check();
    expect(node.firstChild?.lastChild?.attrs).toEqual({
      pageId: B,
      title: 'Levels',
    });
  });

  it('pastes from HTML as a chip', () => {
    const { editor } = setup({ [A]: 'Combat' });
    editor.commands.setContent(
      `<p>See <a data-page-link="${A}">Combat</a> and <a data-page-link="nope">x</a></p>`,
    );
    const json = JSON.stringify(editor.getJSON());
    expect(json).toContain(`"pageId":"${A}"`);
    expect(json.match(/pageLink/g)).toHaveLength(1);
  });
});

describe('typing [[', () => {
  it('reports the query, and inserting replaces it with a chip', () => {
    const { editor, queries } = setup({ [A]: 'Combat' });
    editor.commands.insertContent('Read [[Com');
    const last = queries.at(-1)!;
    expect(last.query).toBe('Com');
    expect(linkMenuOpen(editor)).toBe(true);
    insertPageLink(editor, last.range, { id: A, title: 'Combat' });
    expect(queries.at(-1)).toBeUndefined();
    expect(editor.getText()).toBe('Read Combat ');
    expect(editor.getJSON().content?.[0]?.content?.[1]).toEqual({
      type: 'pageLink',
      attrs: { pageId: A, title: 'Combat' },
    });
  });

  it('hands keys to the menu while open, and Escape closes it', () => {
    const { editor, queries, onKey } = setup({});
    editor.commands.insertContent('[[a');
    const down = new KeyboardEvent('keydown', { key: 'ArrowDown' });
    editor.view.someProp('handleKeyDown', (f) => f(editor.view, down));
    expect(onKey).toHaveBeenCalledWith(down);
    const escape = new KeyboardEvent('keydown', { key: 'Escape' });
    editor.view.someProp('handleKeyDown', (f) => f(editor.view, escape));
    expect(queries.at(-1)).toBeUndefined();
    // Typing on does not reopen it for the same [[.
    editor.commands.insertContent('b');
    expect(linkMenuOpen(editor)).toBe(false);
    // A new [[ does.
    editor.commands.insertContent(' [[');
    expect(linkMenuOpen(editor)).toBe(true);
    // Leaving the editor closes it the same way.
    dismissLinkMenu(editor);
    expect(queries.at(-1)).toBeUndefined();
    editor.commands.insertContent('x');
    expect(linkMenuOpen(editor)).toBe(false);
  });

  it('stays out of code', () => {
    const { editor } = setup({});
    editor.commands.setCodeBlock();
    editor.commands.insertContent('[[a');
    expect(editor.getJSON().content?.[0]?.type).toBe('codeBlock');
    expect(linkMenuOpen(editor)).toBe(false);
  });
});
