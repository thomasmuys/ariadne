import { z } from 'zod';

/** How many opened pages, tasks and conversations the Recent list keeps. */
export const MAX_RECENT = 10;

/** Most favourites a workspace keeps, so the sidebar stays usable. */
export const MAX_FAVOURITES = 100;

/** What a sidebar shortcut points at. */
export const ShortcutKind = z.enum(['page', 'task', 'conversation']);
export type ShortcutKind = z.infer<typeof ShortcutKind>;

/** A page, a task or a conversation, by id. */
export const ShortcutTarget = z.object({ kind: ShortcutKind, id: z.uuid() });
export type ShortcutTarget = z.infer<typeof ShortcutTarget>;

/** One entry in Favourites or Recent, with what the sidebar shows for it. */
export const Shortcut = ShortcutTarget.extend({
  title: z.string(),
  /** A task's handle, such as `T-12`. */
  key: z.string().optional(),
});
export type Shortcut = z.infer<typeof Shortcut>;

/** Favourites in the order they were starred, Recent with the latest first. */
export const Shortcuts = z.object({
  favourites: z.array(Shortcut),
  recent: z.array(Shortcut),
});
export type Shortcuts = z.infer<typeof Shortcuts>;

export const ShortcutMethods = {
  /** Favourites and Recent. Deleted pages, tasks and conversations are left out. */
  'shortcuts.list': {
    params: z
      .undefined()
      .or(z.null())
      .transform(() => undefined),
    result: Shortcuts,
  },
  /** Stars (`starred: true`) or unstars a page, task or conversation. */
  'shortcuts.star': {
    params: ShortcutTarget.extend({ starred: z.boolean() }),
    result: Shortcuts,
  },
  /** Records that the user opened a page, task or conversation, for Recent. */
  'shortcuts.opened': {
    params: ShortcutTarget,
    result: Shortcuts,
  },
} as const;

/** Events the host pushes about shortcuts. */
export const ShortcutEvents = [
  /** Favourites or Recent changed. */
  z.object({
    type: z.literal('event'),
    event: z.literal('shortcuts.changed'),
    data: z.object({}),
  }),
] as const;
