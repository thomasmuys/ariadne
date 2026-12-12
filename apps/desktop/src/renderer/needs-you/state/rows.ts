import {
  isSnoozed,
  NEEDS_YOU_GROUPS,
  RUN_HARNESSES,
  type NeedsYouGroup,
  type NeedsYouItem,
  type NeedsYouKind,
} from '@ariadne/contracts';
import { toolSummary } from '../../runs/tool-text.ts';

/** What each group is called in the list. */
export const GROUP_NAMES: Record<NeedsYouGroup, string> = {
  questions: 'Questions and permissions',
  plans: 'Plans and reviews',
  problems: 'Problems',
  yourTurn: 'Your turn',
};

/** The chip before each row's line: what kind of answer it waits for. */
export const KIND_NAMES: Record<NeedsYouKind, string> = {
  permission: 'Permission',
  review: 'Review ready',
  failed: 'Failed',
};

/** One row of the list: a group's heading or an item. */
export type NeedsYouRow =
  | { type: 'group'; key: string; group: NeedsYouGroup; count: number }
  | { type: 'item'; key: string; item: NeedsYouItem };

/** The items that wait now: snoozed ones are left out. */
export function waitingNow(
  items: readonly NeedsYouItem[],
  now: Date,
): NeedsYouItem[] {
  return items.filter((item) => !isSnoozed(item, now));
}

/**
 * The list's rows: each group that holds items, most urgent first, under its
 * heading, with its items in the order the host sent them (which follows the
 * order the user picked).
 */
export function listRows(items: readonly NeedsYouItem[]): NeedsYouRow[] {
  const byGroup = new Map<NeedsYouGroup, NeedsYouItem[]>();
  for (const item of items) {
    const group = byGroup.get(item.group);
    if (group) group.push(item);
    else byGroup.set(item.group, [item]);
  }
  return NEEDS_YOU_GROUPS.flatMap((group): NeedsYouRow[] => {
    const shown = byGroup.get(group);
    if (!shown) return [];
    return [
      { type: 'group', key: `group:${group}`, group, count: shown.length },
      ...shown.map((item): NeedsYouRow => ({
        type: 'item',
        key: item.key,
        item,
      })),
    ];
  });
}

/** The keys of the items the rows show, top to bottom. */
export function itemKeys(rows: readonly NeedsYouRow[]): string[] {
  return rows.flatMap((row) => (row.type === 'item' ? [row.key] : []));
}

/**
 * The item to show once `gone` left the list: the one after it in the list
 * as it was, if that is still there, else the nearest one before it.
 */
export function nextAfter(
  before: readonly string[],
  gone: string,
  now: readonly string[],
): string | undefined {
  const left = new Set(now);
  const at = before.indexOf(gone);
  if (at < 0) return now[0];
  for (const key of before.slice(at + 1)) if (left.has(key)) return key;
  for (const key of before.slice(0, at).reverse())
    if (left.has(key)) return key;
  return undefined;
}

/** The key one step `by` from `key` in `keys`, kept inside the list. */
export function stepFrom(
  keys: readonly string[],
  key: string | undefined,
  by: 1 | -1,
): string | undefined {
  if (keys.length === 0) return undefined;
  const at = key === undefined ? -1 : keys.indexOf(key);
  if (at < 0) return by === 1 ? keys[0] : keys.at(-1);
  return keys[Math.min(keys.length - 1, Math.max(0, at + by))];
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** How long an item has waited, short: `now`, `24 min`, `2 h`, `3 d`. */
export function waitedFor(since: string, now: Date): string {
  const ms = now.getTime() - Date.parse(since);
  if (ms < MINUTE) return 'now';
  if (ms < HOUR) return `${Math.floor(ms / MINUTE)} min`;
  if (ms < DAY) return `${Math.floor(ms / HOUR)} h`;
  return `${Math.floor(ms / DAY)} d`;
}

/** The same wait in words for screen readers and the item's header. */
export function waitedWords(since: string, now: Date): string {
  const ms = now.getTime() - Date.parse(since);
  if (ms < MINUTE) return 'less than a minute';
  const [count, unit] =
    ms < HOUR
      ? [Math.floor(ms / MINUTE), 'minute']
      : ms < DAY
        ? [Math.floor(ms / HOUR), 'hour']
        : [Math.floor(ms / DAY), 'day'];
  return `${count} ${unit}${count === 1 ? '' : 's'}`;
}

/** Who speaks for an item's agent: Claude, Codex; `The agent` when none. */
export function speakerOfItem(item: Pick<NeedsYouItem, 'harness'>): string {
  return item.harness ? RUN_HARNESSES[item.harness].speaker : 'The agent';
}

/** The row's second line after its chip: what it is about, in short. */
export function itemLine(item: NeedsYouItem): string {
  switch (item.kind) {
    case 'permission': {
      const summary = toolSummary(item.tool, item.input);
      return summary ? `${item.tool}: ${summary}` : `Use ${item.tool}`;
    }
    case 'review':
      return item.branch ? `Branch ${item.branch}` : 'Work to review';
    case 'failed':
      return item.error ?? 'The run stopped on an error.';
  }
}

/** The whole row in words, for screen readers. */
export function rowWords(
  item: NeedsYouItem,
  project: string | undefined,
  now: Date,
): string {
  return [
    item.read ? undefined : 'Unread',
    KIND_NAMES[item.kind],
    item.title,
    itemLine(item),
    project ? `in ${project}` : undefined,
    `waiting ${waitedWords(item.waitingSince, now)}`,
  ]
    .filter((part) => part !== undefined)
    .join(', ');
}
