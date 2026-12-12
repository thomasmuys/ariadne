import { z } from 'zod';

/** How many opened items the Recent list keeps. */
export const MAX_RECENT = 10;

/** Most favourites a workspace keeps, so the sidebar stays usable. */
export const MAX_FAVOURITES = 100;

/** What a sidebar shortcut points at. */
export const ShortcutKind = z.enum(['page', 'task', 'conversation']);
export type ShortcutKind = z.infer<typeof ShortcutKind>;

/** A page, a task or a conversation, by id. */
export const ShortcutTarget = z.object({ kind: ShortcutKind, id: z.uuid() });
export type ShortcutTarget = z.infer<typeof ShortcutTarget>;

/** What Recent lists: what can be starred, mail messages and agent runs. */
export const RecentKind = z.enum([...ShortcutKind.options, 'mail', 'run']);
export type RecentKind = z.infer<typeof RecentKind>;

/**
 * An item opened, by id: a mail message by its number in the mailbox, as
 * text, anything else by its UUID.
 */
export const RecentTarget = z.union([
  ShortcutTarget,
  z.object({ kind: z.literal('run'), id: z.uuid() }),
  z.object({
    kind: z.literal('mail'),
    id: z.string().regex(/^[1-9]\d{0,14}$/),
  }),
]);
export type RecentTarget = z.infer<typeof RecentTarget>;

/** What the sidebar shows for an entry. */
const ShortcutText = z.object({
  /** A page's, task's or conversation's title, a message's subject, a run's title. */
  title: z.string(),
  /** A task's handle, such as `T-12`. */
  key: z.string().optional(),
});

/** One entry in Favourites, with what the sidebar shows for it. */
export const Shortcut = ShortcutTarget.extend(ShortcutText.shape);
export type Shortcut = z.infer<typeof Shortcut>;

/** One entry in Recent, with what the sidebar shows for it. */
export const RecentItem = z.object({
  kind: RecentKind,
  id: z.string(),
  ...ShortcutText.shape,
});
export type RecentItem = z.infer<typeof RecentItem>;

/** Favourites in the order they were starred, Recent with the latest first. */
export const Shortcuts = z.object({
  favourites: z.array(Shortcut),
  recent: z.array(RecentItem),
});
export type Shortcuts = z.infer<typeof Shortcuts>;

export const ShortcutMethods = {
  /** Favourites and Recent. Deleted items are left out. */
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
  /**
   * Records that the user opened a page, task, conversation, mail message
   * or agent run, for Recent.
   */
  'shortcuts.opened': {
    params: RecentTarget,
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
