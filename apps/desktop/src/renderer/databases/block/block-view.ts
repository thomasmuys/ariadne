import type { DatabaseBlockAttrs } from '@ariadne/contracts';
import type { DatabaseBlockActions, DatabaseBlockView } from '@ariadne/editor';
import type { DatabaseTable } from '../table/database-table.ts';
import { renameRow } from '../table/row-actions.ts';
import { latestAnswer } from '../../latest-answer.ts';
import { createMenuButton } from '../../menu-button.ts';
import type { Shell } from '../../shell.ts';
import { blockState, stateText, type BlockState } from './block-state.ts';
import {
  blockParts,
  blockTable,
  menuChoices,
  type BlockParts,
  type Choice,
} from './block-parts.ts';

/*
 * One database block in a page (#911): a head with the database's name,
 * Open and a menu, then the database's rows in the block's view, drawn by
 * the same table, cards and dates a database page uses. A linked view
 * without a database asks for one; a database that went says where.
 */

export interface BlockViewOptions {
  shell: Shell;
  dom: HTMLElement;
  attrs: DatabaseBlockAttrs;
  actions: DatabaseBlockActions;
  /** The page the block is in. */
  pageId(): string | undefined;
  /** Trashed pages' titles by id, once read; undefined until then. */
  trash(): ReadonlyMap<string, string> | undefined;
  /** Reads the trash, after which every block draws again; `force` reads it even if the pages look the same. */
  readTrash(force?: boolean): void;
  /** Makes a view of `databaseId` for a linked view; its id, if made. */
  newView(databaseId: string): Promise<string | undefined>;
  /** Its database was just made: the keyboard goes to its name. */
  fresh: boolean;
  /** The block went: forget it. */
  gone(): void;
}

export interface BlockView extends DatabaseBlockView {
  /** Draws again: the pages, the trash or the host changed. */
  refresh(): void;
  setConnected(connected: boolean): void;
  readonly table: DatabaseTable | undefined;
  /** Adds a row to the database shown, as New row does. */
  newRow(): void;
}

/** What the button under a note does, by the block's state. */
const FIXES: Partial<Record<BlockState['kind'], string>> = {
  trashed: 'Restore',
  page: 'Turn into a database',
  deleted: 'Remove block',
};

export function createBlockView(options: BlockViewOptions): BlockView {
  const { shell, dom, actions } = options;
  let attrs = options.attrs;
  let state: BlockState = { kind: 'loading' };
  /** A view chosen in a page that can't keep it, shown for this visit. */
  let chosen: string | undefined;
  let table: ReturnType<typeof blockTable> | undefined;
  /** The block left the page: late answers and queued draws do nothing. */
  let destroyed = false;
  const links = latestAnswer();

  const remove = () => removeBlock(shell, state, actions);
  const parts = blockParts(dom);
  const { name, picker } = parts;
  const menuButton = createMenuButton<Choice>({
    button: parts.more,
    menu: parts.menu,
    label: 'Database block',
    floating: true,
    choices: () => menuChoices(state, actions, { open: openDatabase, remove }),
    choose: (choice) => choice.run(),
  });
  parts.open.addEventListener('click', () => openDatabase());
  parts.fix.addEventListener('click', () => {
    const back = putBack(shell, state, attrs.databaseId);
    if (!back) remove();
    // Deleted for good meanwhile: read the trash again to say so.
    else back.catch(() => options.readTrash(true));
  });
  followName(name, {
    rename(value) {
      if (state.kind === 'database') {
        renameRow(shell, state.page.id, value, { soon: true });
      }
    },
    toRows: () => table?.table.focus(),
    leave: () => actions.leave(),
  });
  picker.addEventListener('change', () => {
    if (picker.value) shell.run(link(picker.value));
  });

  function openDatabase(): void {
    if (state.kind === 'database' || state.kind === 'page') {
      shell.run(shell.openPage(state.page.id));
    }
  }

  /** Shows database `id` in a view of its own, as a linked view. */
  async function link(id: string): Promise<void> {
    const asked = links.ask();
    picker.disabled = true;
    // newView says what went wrong itself and never throws.
    const viewId = await options.newView(id);
    if (asked.stale()) return;
    picker.disabled = false;
    actions.setAttrs({ databaseId: id, viewId: viewId ?? '' });
    table?.table.focus();
  }

  const makeTable = () =>
    blockTable({
      shell,
      rows: parts.rows,
      leave: () => actions.leave(),
      database: () => (state.kind === 'database' ? state.page : undefined),
      shown: {
        read: () => chosen ?? (attrs.viewId || undefined),
        keep: (id) => {
          chosen = id;
          actions.setAttrs({ ...attrs, viewId: id });
        },
      },
    });

  function draw(): void {
    if (destroyed) return;
    state = blockState({
      attrs,
      pages: shell.pages,
      pageId: options.pageId(),
      trash: options.trash(),
    });
    if (state.kind === 'loading') options.readTrash();
    dom.classList.toggle('missing', state.kind !== 'database');
    drawHead(parts, state, actions.editable());
    drawState(parts, state, {
      databases: shell.pages.filter((page) => page.isDatabase),
      editable: actions.editable(),
      connected: shell.connected,
    });
    if (state.kind === 'database') table ??= makeTable();
    table?.table.show(state.kind === 'database' ? state.page : undefined);
  }

  draw();
  if (options.fresh) setTimeout(() => name.focus(), 0);

  return {
    get table() {
      return table?.table;
    },
    newRow: () => table?.newRow(),
    update(next) {
      attrs = next;
      chosen = undefined;
      draw();
    },
    focus() {
      if (state.kind === 'pick') picker.focus();
      else if (state.kind === 'database') table?.table.focus();
      else (parts.fix.hidden ? dom : parts.fix).focus();
    },
    refresh: draw,
    setConnected(connected) {
      if (destroyed) return;
      table?.table.setConnected(connected);
      draw();
    },
    destroy() {
      destroyed = true;
      links.drop();
      menuButton.close();
      picker.close();
      table?.destroy();
      table = undefined;
      options.gone();
    },
  };
}

/**
 * The button under a note: puts a trashed database back, or turns its page
 * into one. Undefined when there is nothing to put back.
 */
function putBack(
  shell: Shell,
  state: BlockState,
  id: string,
): Promise<void> | undefined {
  const back =
    state.kind === 'trashed'
      ? shell.api.call('pages.untrash', { id })
      : state.kind === 'page'
        ? shell.api.call('pages.setDatabase', { id, isDatabase: true })
        : undefined;
  if (!back) return undefined;
  const done = back.then(() => shell.refresh());
  shell.run(done);
  return done;
}

/** The head: the database's name, editable for an inline one. */
function drawHead(
  { head, name, linked }: BlockParts,
  state: BlockState,
  editable: boolean,
): void {
  head.hidden = state.kind !== 'database';
  if (state.kind !== 'database') return;
  const { page, inline } = state;
  // Never under the keys: a name being typed stays as typed.
  if (document.activeElement !== name) name.value = page.title;
  name.readOnly = !inline || !editable;
  name.tabIndex = name.readOnly ? -1 : 0;
  linked.textContent = inline ? '' : 'Linked view';
  linked.hidden = inline;
}

/** What the note says: the state, or how to pick a database. */
function noteText(state: BlockState, databases: number): string {
  if (state.kind !== 'pick') return stateText(state);
  return databases > 0
    ? 'Pick the database this view shows.'
    : 'No database yet: turn a page into one, or type /database.';
}

/** The note, its button and the database pick, for every state. */
function drawState(
  { note, fix, pick, picker }: BlockParts,
  state: BlockState,
  input: {
    databases: readonly { id: string; title: string }[];
    editable: boolean;
    connected: boolean;
  },
): void {
  const text = noteText(state, input.databases.length);
  note.hidden = !text;
  note.textContent = text;
  const label = FIXES[state.kind];
  fix.hidden = !label || !input.editable;
  fix.textContent = label ?? '';
  fix.disabled = !input.connected;
  pick.hidden = state.kind !== 'pick';
  if (pick.hidden) return;
  // A first choice that picks nothing, so no database looks picked.
  picker.setChoices([
    { value: '', text: 'Choose a database' },
    ...input.databases.map((p) => ({
      value: p.id,
      text: p.title || 'Untitled',
    })),
  ]);
  picker.disabled = !input.editable || !input.connected;
}

/** The name field: typing renames, Enter or Down goes to the rows, Esc leaves. */
function followName(
  name: HTMLInputElement,
  to: { rename(value: string): void; toRows(): void; leave(): void },
): void {
  name.addEventListener('input', () => to.rename(name.value));
  name.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === 'ArrowDown') {
      event.preventDefault();
      to.toRows();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      to.leave();
    }
  });
}

/** Takes the block out; an inline database stays as a subpage. */
function removeBlock(
  shell: Shell,
  state: BlockState,
  actions: DatabaseBlockActions,
): void {
  const inline = state.kind === 'database' && state.inline;
  const title = (state.kind === 'database' && state.page.title) || 'Untitled';
  actions.remove();
  shell.showNotice(
    inline
      ? `Removed the block. “${title}” is still a subpage here.`
      : 'Removed the block. Ctrl+Z puts it back.',
  );
}
