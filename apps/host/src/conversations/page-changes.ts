import {
  pagePlace,
  PageCopyUndo,
  PageIcon,
  PageId,
  type Page,
} from '@ariadne/contracts';
import { z } from 'zod';
import { AGENT_ORIGIN } from '../origins.ts';
import { copyUndo } from '../page-copy.ts';
import type { PageStore } from '../pages.ts';
import type { TaskStore } from '../tasks/store.ts';
import type { NewChange } from './changes.ts';
import { field } from './tools.ts';

export const PAGE_UNDO = [
  /** The Yjs update that reverses the edit, in base64. */
  z.object({ kind: z.literal('page-edited'), update: z.string() }),
  /** The title before, and the one the chat gave. */
  z.object({
    kind: z.literal('page-renamed'),
    title: z.string(),
    renamed: z.string(),
  }),
  z.object({
    kind: z.literal('page-created'),
    copy: PageCopyUndo.optional(),
    parent: z.object({ id: PageId, updatedAt: z.string() }).optional(),
  }),
  z.object({ kind: z.literal('page-restored'), copy: PageCopyUndo }),
  z.object({
    kind: z.literal('page-icon-changed'),
    before: PageIcon,
    after: PageIcon,
  }),
  z.object({ kind: z.literal('page-duplicated'), copy: PageCopyUndo }),
  z.object({
    kind: z.literal('page-moved'),
    parentId: PageId.nullable(),
    projectId: z.uuid().nullable(),
    index: z.number(),
    position: z.number(),
    movedParent: PageId.nullable(),
    movedProject: z.uuid().nullable(),
  }),
] as const;

type PageUndo = z.infer<(typeof PAGE_UNDO)[number]>;
const KINDS = new Set<string>(PAGE_UNDO.map((undo) => undo.shape.kind.value));
export const isPageUndo = <U extends { kind: string }>(
  undo: U | PageUndo,
): undo is PageUndo => KINDS.has(undo.kind);

interface Stores {
  pages: PageStore;
  tasks: TaskStore;
}
type Watcher = (stores: Stores, args: unknown) => () => NewChange | undefined;

const ref = (page: Page) => ({
  kind: 'page' as const,
  id: page.id,
  title: page.title || 'Untitled',
});

/** A template, including the daily note's, can create tasks too. A
 * restored branch brings back only pages. Capture only this call's additions. */
function addedPages(
  action: 'create' | 'duplicate' | 'restore' | 'daily',
): Watcher {
  return ({ pages, tasks }, args) => {
    const before = new Set(pages.list().map((p) => p.id));
    const copiesTasks =
      action === 'duplicate' ||
      action === 'daily' ||
      field(args, 'template') !== undefined;
    const known = copiesTasks
      ? new Set(tasks.list().map((t) => t.id))
      : undefined;
    return () => {
      const added = pages.list().filter((p) => !before.has(p.id));
      const root = added.find((p) => !p.parentId || before.has(p.parentId));
      if (!root) return undefined;
      // On the first day the host makes the Daily notes parent too. Link
      // the change to the note, and never trash another day's note with it.
      const note =
        action === 'daily'
          ? added.find((p) => p.parentId === root.id)
          : undefined;
      const taskIds = known
        ? tasks
            .list()
            .filter((t) => !known.has(t.id))
            .map((t) => t.id)
        : [];
      const copy = () =>
        copyUndo(note ? [note.id] : added.map((p) => p.id), tasks, taskIds);
      if (action === 'duplicate')
        return {
          ref: ref(root),
          summary: 'Duplicated',
          undo: { kind: 'page-duplicated', copy: copy() },
        };
      if (action === 'restore')
        return {
          ref: ref(root),
          summary: 'Restored from the trash',
          undo: { kind: 'page-restored', copy: copy() },
        };
      return {
        ref: ref(note ?? root),
        summary: 'Created',
        undo: {
          kind: 'page-created',
          ...(known ? { copy: copy() } : {}),
          ...(note
            ? { parent: { id: root.id, updatedAt: root.updatedAt } }
            : {}),
        },
      };
    };
  };
}

export const PAGE_WATCHERS: Record<string, Watcher | undefined> = {
  create_page: addedPages('create'),
  duplicate_page: addedPages('duplicate'),
  restore_page: addedPages('restore'),
  daily_note: addedPages('daily'),
  set_page_icon: ({ pages }, args) => {
    const id = field(args, 'id');
    const page = () => pages.list().find((p) => p.id === id);
    const before = page();
    return () => {
      const after = page();
      if (!before || !after || before.icon === after.icon) return undefined;
      return {
        ref: ref(after),
        summary: 'Changed the icon of',
        undo: {
          kind: 'page-icon-changed',
          before: before.icon,
          after: after.icon,
        },
      };
    };
  },
  move_page: (stores, args) => {
    const id = field(args, 'id');
    const all = stores.pages.list();
    const before = all.find((p) => p.id === id);
    return () => {
      const after = stores.pages.list().find((p) => p.id === id);
      if (
        !before ||
        !after ||
        (before.parentId === after.parentId &&
          before.projectId === after.projectId &&
          before.position === after.position)
      )
        return undefined;
      return {
        ref: ref(after),
        summary: 'Moved',
        undo: {
          kind: 'page-moved',
          ...pagePlace(all, before),
          position: after.position,
          movedParent: after.parentId,
          movedProject: after.projectId,
        },
      };
    };
  },
};

export function undoPage(
  { pages, tasks }: Stores,
  id: string,
  undo: PageUndo,
): void {
  switch (undo.kind) {
    case 'page-restored':
    case 'page-duplicated':
      pages.copies.undo(id, tasks, undo.copy);
      return;
    case 'page-moved': {
      const stillThere = pages
        .list()
        .some(
          (page) =>
            page.id === id &&
            page.parentId === undo.movedParent &&
            page.projectId === undo.movedProject &&
            page.position === undo.position,
        );
      if (stillThere)
        pages.move(id, undo.parentId, undo.index, AGENT_ORIGIN, undo.projectId);
      return;
    }
    case 'page-icon-changed':
      if (pages.list().find((p) => p.id === id)?.icon === undo.after)
        pages.setIcon(id, undo.before, AGENT_ORIGIN);
      return;
    case 'page-created':
      return undoCreated({ pages, tasks }, id, undo);
    case 'page-edited':
      pages.applyUpdate(id, Buffer.from(undo.update, 'base64'), AGENT_ORIGIN);
      return;
    case 'page-renamed': {
      const page = pages.list().find((p) => p.id === id);
      if (!page || page.title === undo.renamed)
        pages.rename(id, undo.title, AGENT_ORIGIN);
      return;
    }
  }
}

function undoCreated(
  { pages, tasks }: Stores,
  id: string,
  undo: Extract<PageUndo, { kind: 'page-created' }>,
) {
  if (undo.copy) {
    pages.copies.undo(id, tasks, undo.copy);
    if (undo.parent) {
      const parent = undo.parent;
      const all = pages.list();
      if (
        all.some(
          (p) => p.id === parent.id && p.updatedAt === parent.updatedAt,
        ) &&
        !all.some((p) => p.parentId === parent.id)
      )
        pages.delete(parent.id, AGENT_ORIGIN);
    }
    return;
  }
  // Already in the trash is as good as undone.
  if (pages.list().some((p) => p.id === id)) pages.delete(id, AGENT_ORIGIN);
}
