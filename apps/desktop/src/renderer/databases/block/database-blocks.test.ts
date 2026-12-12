// @vitest-environment happy-dom
import type { DatabaseBlockAttrs } from '@ariadne/contracts';
import type { DatabaseBlockActions } from '@ariadne/editor';
import { describe, expect, it } from 'vitest';
import { DB, FIRST_VIEW, NEW, page, setup } from '../table/table-test-setup.ts';

/*
 * Database blocks in a page (#911), over the window of the table's tests:
 * the Recipes database (Soup, Stew), shown in a block of the Notes page.
 */

const NOTES = '00000000-0000-4000-8000-0000000000aa';

/** A window with the Notes page open, the Recipes database inside it or not. */
function blocks({ inline = true } = {}) {
  const t = setup();
  t.shell.pages = [
    page(NOTES, 'Notes'),
    ...t.shell.pages.map((p) =>
      p.id === DB ? { ...p, parentId: inline ? NOTES : null } : p,
    ),
  ];
  t.shell.current = { ...t.shell.current, id: NOTES };
  t.shell.renderTree();
  return { t, editor: t.database.editorOptions.databaseBlocks };
}

/** A block's place in a page, as the editor would hand it to the app. */
function mount(
  b: ReturnType<typeof blocks>,
  attrs: DatabaseBlockAttrs,
  editable = true,
) {
  const dom = document.createElement('div');
  document.body.append(dom);
  const did: string[] = [];
  const saved: DatabaseBlockAttrs[] = [];
  const actions: DatabaseBlockActions = {
    setAttrs: (next) => {
      saved.push(next);
      view.update(next);
    },
    becomePageLink: (id) => did.push(`link ${id}`),
    remove: () => did.push('remove'),
    leave: () => did.push('leave'),
    editable: () => editable,
  };
  const view = b.editor.mount(dom, attrs, actions);
  const button = (name: string) =>
    [...dom.querySelectorAll('button')].find(
      (el) => el.textContent === name || el.getAttribute('aria-label') === name,
    );
  return { dom, view, did, saved, button };
}

const note = (dom: HTMLElement) =>
  dom.querySelector<HTMLElement>('.db-block-note:not([hidden])')?.textContent;
const titles = (dom: HTMLElement) =>
  [...dom.querySelectorAll('tbody .db-title')].map((b) => b.textContent);
const menuItems = () =>
  [...document.querySelectorAll('[role="menuitem"]')].map((i) => i.textContent);

describe('database blocks', () => {
  it('shows an inline database’s rows under a name to rename', async () => {
    const b = blocks();
    const m = mount(b, { databaseId: DB, viewId: '' });
    await b.t.settle();
    expect(titles(m.dom)).toEqual(['🍲Soup', 'Stew']);
    const name = m.dom.querySelector<HTMLInputElement>('.db-block-name')!;
    expect(name.value).toBe('Recipes');
    expect(name.readOnly).toBe(false);
    name.value = 'Dinners';
    name.dispatchEvent(new Event('input'));
    expect(b.t.shell.pendingRenames.get(DB)).toBe('Dinners');
    m.button('Database block actions')!.click();
    expect(menuItems()).toEqual([
      'Open as page',
      'Turn into page',
      'Remove block',
    ]);
    expect(b.t.errors).toEqual([]);
  });

  it('turns into a link to its page, or goes without taking the database', async () => {
    const b = blocks();
    const m = mount(b, { databaseId: DB, viewId: '' });
    await b.t.settle();
    m.button('Database block actions')!.click();
    [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
      .find((i) => i.textContent === 'Turn into page')!
      .click();
    expect(m.did).toEqual([`link ${DB}`]);
    m.button('Database block actions')!.click();
    [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
      .find((i) => i.textContent === 'Remove block')!
      .click();
    expect(m.did).toEqual([`link ${DB}`, 'remove']);
    expect(b.t.notices.at(-1)?.text).toBe(
      'Removed the block. “Recipes” is still a subpage here.',
    );
    expect(b.t.calls.map((c) => c.method)).not.toContain('pages.delete');
  });

  it('keeps the view a linked view shows in the page', async () => {
    const b = blocks({ inline: false });
    const m = mount(b, { databaseId: DB, viewId: FIRST_VIEW });
    await b.t.settle();
    expect(m.dom.querySelector('.db-block-linked')?.textContent).toBe(
      'Linked view',
    );
    expect(
      m.dom.querySelector<HTMLInputElement>('.db-block-name')!.readOnly,
    ).toBe(true);
    m.dom.querySelector<HTMLButtonElement>('[aria-label="New view"]')!.click();
    await b.t.settle();
    const made = b.t.views.list().at(-1)!.id;
    expect(m.saved.at(-1)).toEqual({ databaseId: DB, viewId: made });
    m.button('Database block actions')!.click();
    expect(menuItems()).toEqual(['Open as page', 'Remove block']);
  });

  it('asks a linked view for its database, then makes it a view of its own', async () => {
    const b = blocks({ inline: false });
    const m = mount(b, { databaseId: '', viewId: '' });
    await b.t.settle();
    expect(note(m.dom)).toBe('Pick the database this view shows.');
    const picker = m.dom.querySelector<HTMLButtonElement & { value: string }>(
      '.db-block-pick',
    )!;
    picker.value = DB;
    picker.dispatchEvent(new Event('change'));
    await b.t.settle();
    const create = b.t.calls.find((c) => c.method === 'databases.createView');
    expect(create?.params).toEqual({ databaseId: DB, name: 'Notes' });
    expect(m.saved.at(-1)).toEqual({
      databaseId: DB,
      viewId: b.t.views.list().at(-1)!.id,
    });
    expect(titles(m.dom)).toEqual(['🍲Soup', 'Stew']);
  });

  it('says when its database is in the trash, and puts it back', async () => {
    const b = blocks();
    b.t.handlers['pages.listTrash'] = () => [
      {
        id: DB,
        title: 'Recipes',
        projectId: null,
        trashedAt: '2026-12-12T00:00:00.000Z',
        subpages: 2,
      },
    ];
    b.t.shell.pages = b.t.shell.pages.filter((p) => p.id !== DB);
    const m = mount(b, { databaseId: DB, viewId: '' });
    expect(note(m.dom)).toBe('Loading…');
    await b.t.settle();
    expect(note(m.dom)).toBe('“Recipes” is in the trash.');
    m.button('Restore')!.click();
    await b.t.settle();
    expect(b.t.calls.at(-1)?.params).toEqual({ id: DB });
    expect(b.t.calls.map((c) => c.method)).toContain('pages.untrash');
  });

  it('says when its database is gone for good, and offers to remove the block', async () => {
    const b = blocks();
    b.t.handlers['pages.listTrash'] = () => [];
    b.t.shell.pages = b.t.shell.pages.filter((p) => p.id !== DB);
    const m = mount(b, { databaseId: DB, viewId: '' });
    await b.t.settle();
    expect(note(m.dom)).toBe('This database was deleted.');
    m.view.focus();
    expect(document.activeElement).toBe(m.button('Remove block'));
    m.button('Remove block')!.click();
    expect(m.did).toEqual(['remove']);
  });

  it('turns a page back into a database from its block', async () => {
    const b = blocks();
    b.t.shell.pages = b.t.shell.pages.map((p) =>
      p.id === DB ? { ...p, isDatabase: false } : p,
    );
    const m = mount(b, { databaseId: DB, viewId: '' });
    expect(note(m.dom)).toBe('“Recipes” isn’t a database.');
    m.button('Turn into a database')!.click();
    await b.t.settle();
    expect(
      b.t.calls.find((c) => c.method === 'pages.setDatabase')?.params,
    ).toEqual({ id: DB, isDatabase: true });
  });

  it('makes a database inside the open page, but not inside a database', async () => {
    const b = blocks();
    b.t.handlers['pages.setDatabase'] = ({ id }) =>
      page(id as string, '', { parentId: NOTES, isDatabase: true });
    const made = await b.editor.createInline();
    const create = b.t.calls.find((c) => c.method === 'pages.create');
    expect(create?.params).toEqual({ parentId: NOTES });
    expect(made).toEqual({ databaseId: NEW, viewId: '' });
    expect(
      b.t.shell.pages.find((p) => p.id === made?.databaseId)?.isDatabase,
    ).toBe(true);
    b.t.shell.current = { ...b.t.shell.current, id: DB };
    expect(await b.editor.createInline()).toBeUndefined();
    expect(b.t.notices.at(-1)?.text).toMatch(/can’t hold another database/);
  });

  it('gives the commands its table while the keys are in it, and lets go when it goes', async () => {
    const b = blocks();
    const before = b.t.listeners.length;
    const m = mount(b, { databaseId: DB, viewId: '' });
    await b.t.settle();
    expect(b.t.listeners.length).toBeGreaterThan(before);
    const cell = m.dom.querySelector<HTMLButtonElement>('tbody .db-title')!;
    cell.focus();
    expect(
      b.t.shell.commands.list().some((c) => c.id === 'database.openRow'),
    ).toBe(true);
    b.t.shell.commands.run('database.openRow');
    expect(b.t.opened.at(-1)).toBe(cell.closest('tr')?.getAttribute('data-id'));
    const peeks = () => document.querySelectorAll('body > .row-peek').length;
    expect(peeks()).toBe(1);
    m.view.destroy();
    expect(b.t.listeners.length).toBe(before);
    expect(peeks()).toBe(0);
  });

  it('leaves nothing behind when it goes, peek and drags included', async () => {
    const b = blocks();
    const before = b.t.listeners.length;
    // Document drag listeners the block adds: each goes with its signal
    // or is taken off by hand.
    const signals: AbortSignal[] = [];
    const unsignalled = new Set<unknown>();
    const add = document.addEventListener.bind(document);
    const remove = document.removeEventListener.bind(document);
    document.addEventListener = ((
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: AddEventListenerOptions | boolean,
    ) => {
      const signal = typeof options === 'object' ? options.signal : undefined;
      if (type === 'dragend' && signal) signals.push(signal);
      else if (type === 'dragend') unsignalled.add(listener);
      add(type, listener, options);
    }) as typeof document.addEventListener;
    document.removeEventListener = ((
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: EventListenerOptions | boolean,
    ) => {
      unsignalled.delete(listener);
      remove(type, listener, options);
    }) as typeof document.removeEventListener;
    try {
      const m = mount(b, { databaseId: DB, viewId: '' });
      await b.t.settle();
      const soup = m.dom.querySelector<HTMLButtonElement>('tbody .db-title')!;
      soup.focus();
      b.t.key(soup, ' ');
      await b.t.settle();
      expect(document.querySelectorAll('.row-peek:not([hidden])')).toHaveLength(
        1,
      );
      m.view.destroy();
      await b.t.settle();
      expect(document.querySelectorAll('body > .row-peek')).toHaveLength(0);
      expect(signals.length).toBeGreaterThan(0);
      expect(signals.every((signal) => signal.aborted)).toBe(true);
      expect(unsignalled.size).toBe(0);
      expect(b.t.listeners.length).toBe(before);
    } finally {
      document.addEventListener = add;
      document.removeEventListener = remove;
    }
  });

  it('draws nothing once gone, even from a draw it queued', async () => {
    const b = blocks();
    const m = mount(b, { databaseId: DB, viewId: '' });
    m.view.destroy();
    await b.t.settle();
    expect(document.querySelectorAll('body > .row-peek')).toHaveLength(0);
    b.t.shell.renderTree();
    expect(document.querySelectorAll('body > .row-peek')).toHaveLength(0);
  });

  it('says why /database does nothing while the host is away', async () => {
    const b = blocks();
    b.t.shell.connected = false;
    expect(await b.editor.createInline()).toBeUndefined();
    expect(b.t.notices.at(-1)?.text).toMatch(/isn’t answering/);
    expect(b.t.calls.map((c) => c.method)).not.toContain('pages.create');
  });
});
