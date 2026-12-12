import type { DatabaseBlockAttrs } from '@ariadne/contracts';
import type { DatabaseBlocks } from '@ariadne/editor';
import type { DatabaseTable } from '../table/database-table.ts';
import { latestAnswer } from '../../latest-answer.ts';
import type { Shell } from '../../shell.ts';
import { createBlockView, type BlockView } from './block-view.ts';

/*
 * Database blocks in the open page (#911): `/database` makes a database as
 * a subpage and shows it in place; `/linked view` shows a view of its own
 * of a database from elsewhere. Every block follows the page list, so a
 * database renamed, trashed or turned back into a page shows so at once.
 */

export interface DatabaseBlocksHandle {
  /** What page editors need to draw database blocks. */
  readonly editor: DatabaseBlocks;
  /** Draws every block again, after the pages changed. */
  refresh(): void;
  setConnected(connected: boolean): void;
  /** The block table the keyboard was last in, for the table's commands. */
  active(): DatabaseTable | undefined;
  /** Adds a row to that block's database; false when no block is active. */
  newRow(): boolean;
}

/** Longest view name (`DatabaseViewName`). */
const MAX_VIEW_NAME = 60;

const OFFLINE_TEXT =
  'Ariadne’s background service isn’t answering, so the database wasn’t made. Try again in a moment.';

const NESTED_TEXT =
  'A database’s subpages are its rows, so it can’t hold another database. Add it to a page instead.';

export function createDatabaseBlocks(shell: Shell): DatabaseBlocksHandle {
  const { api } = shell;
  const views = new Set<BlockView>();
  /** Trashed pages' titles by id, and the page count they were read at. */
  let trash: Map<string, string> | undefined;
  let trashAt = -1;
  const trashReads = latestAnswer();
  /** A database just made: its block puts the keyboard on its name. */
  let fresh: string | undefined;

  const drawAll = () => views.forEach((view) => view.refresh());

  /** Reads the trash once per page count, for blocks whose database went. */
  function readTrash(force = false): void {
    if (!force && trashAt === shell.pages.length) return;
    trashAt = shell.pages.length;
    const asked = trashReads.ask();
    api.call('pages.listTrash').then(
      (list) => {
        if (asked.stale()) return;
        trash = new Map(list.map((page) => [page.id, page.title]));
        drawAll();
      },
      (error: unknown) => {
        if (!asked.stale()) shell.showError(error);
      },
    );
  }

  /** The open page, if a database can go inside it. */
  function hostPage(): string | undefined {
    const id = shell.current?.id;
    const page = shell.pages.find((p) => p.id === id);
    if (page?.isDatabase) {
      shell.showNotice(NESTED_TEXT);
      return undefined;
    }
    return id;
  }

  async function createInline(): Promise<DatabaseBlockAttrs | undefined> {
    const parentId = hostPage();
    if (!parentId) return undefined;
    if (!shell.connected) {
      shell.showNotice(OFFLINE_TEXT);
      return undefined;
    }
    const page = await api.call('pages.create', { parentId });
    const database = await api
      .call('pages.setDatabase', { id: page.id, isDatabase: true })
      .catch((error: unknown) => {
        // No empty subpage left behind.
        void api.call('pages.delete', { id: page.id }).catch(() => {});
        throw error;
      });
    shell.pages = [
      ...shell.pages.filter((p) => p.id !== database.id),
      database,
    ];
    shell.renderTree();
    fresh = database.id;
    return { databaseId: database.id, viewId: '' };
  }

  /** A view of `databaseId` of its own, named after the open page. */
  async function newView(databaseId: string): Promise<string | undefined> {
    const page = shell.pages.find((p) => p.id === shell.current?.id);
    const name = (page?.title.trim() || 'Linked view').slice(0, MAX_VIEW_NAME);
    try {
      const view = await api.call('databases.createView', { databaseId, name });
      return view.id;
    } catch (error) {
      // Full of views: the block shows the first one instead.
      shell.showError(error);
      return undefined;
    }
  }

  const activeView = () => [...views].find((view) => view.table?.active);

  const editor: DatabaseBlocks = {
    mount(dom, attrs, actions) {
      const made = fresh !== undefined && fresh === attrs.databaseId;
      if (made) fresh = undefined;
      const view = createBlockView({
        shell,
        dom,
        attrs,
        actions,
        pageId: () => shell.current?.id,
        trash: () => trash,
        readTrash,
        newView,
        fresh: made,
        gone: () => views.delete(view),
      });
      views.add(view);
      // A page's editor mounts before the window calls the page open.
      queueMicrotask(() => view.refresh());
      return view;
    },
    createInline: () =>
      createInline().catch((error: unknown) => {
        shell.showError(error);
        return undefined;
      }),
  };

  return {
    editor,
    refresh() {
      // A page left or came back: what the trash holds may have changed.
      if (trashAt !== shell.pages.length) {
        trash = undefined;
        trashReads.drop();
      }
      drawAll();
    },
    setConnected(connected) {
      views.forEach((view) => view.setConnected(connected));
    },
    active: () => activeView()?.table,
    newRow() {
      const view = activeView();
      view?.newRow();
      return view !== undefined;
    },
  };
}
