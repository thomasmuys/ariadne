import {
  compareNeedsYou,
  isSnoozed,
  MAX_NEEDS_YOU_ITEMS,
  NEEDS_YOU_HISTORY_DAYS,
  needsAnswer,
  needsYouByProject,
  needsYouCount,
  needsYouGroup,
  type NeedsYouAnswer,
  type NeedsYouCounts,
  type NeedsYouDraft,
  type NeedsYouHistoryEntry,
  type NeedsYouItem,
  type NeedsYouOrder,
  type NeedsYouOutcome,
} from '@ariadne/contracts';
import {
  and,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  lt,
  type SQL,
} from 'drizzle-orm';
import type { WorkspaceDb } from '../db/index.ts';
import { needsYouHistory, needsYouState } from '../db/needs-you-schema.ts';
import { RpcError } from '../rpc.ts';
import type { NeedsYouSource } from './source.ts';

type StateRow = typeof needsYouState.$inferSelect;

const DAY_MS = 24 * 60 * 60 * 1000;
/** How often old history is cleared, at most. */
const PRUNE_EVERY_MS = 60 * 60 * 1000;
/** Most keys one SQL `IN` list holds, below SQLite's variable limit. */
const KEYS_PER_QUERY = 500;

export interface NeedsYouOptions {
  db: WorkspaceDb;
  sources: readonly NeedsYouSource[];
  now?: () => Date;
}

/**
 * Everything that waits on the user, across all projects (epic #898): it
 * gathers items from its sources and keeps only the user's own state of
 * them (read, snoozed until, done) and a history of what left. Every count
 * comes from `needsYouCount`, so views agree. Listeners hear the new counts
 * whenever an item comes or leaves, or its state changes.
 */
export class NeedsYou {
  readonly #db: WorkspaceDb;
  readonly #sources: readonly NeedsYouSource[];
  readonly #now: () => Date;
  readonly #listeners = new Set<(counts: NeedsYouCounts) => void>();
  /** Items being answered here, with the answer in words, for their history. */
  readonly #answering = new Map<string, string>();
  #prunedAt = 0;

  constructor({ db, sources, now = () => new Date() }: NeedsYouOptions) {
    this.#db = db;
    this.#sources = sources;
    this.#now = now;
    for (const source of sources)
      source.onChange((scope, items) => {
        if (this.#reconcile(scope, items)) this.#emit();
      });
    this.#reconcileAll();
  }

  /** Calls `listener` with the new counts after every change. */
  onChange(listener: (counts: NeedsYouCounts) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** What waits on the user in `order`, snoozed items too, and the count. */
  list(order: NeedsYouOrder = 'urgent'): {
    items: NeedsYouItem[];
    count: number;
  } {
    const now = this.#now();
    const items = this.#items(now).sort((a, b) => compareNeedsYou(a, b, order));
    return {
      items: items.slice(0, MAX_NEEDS_YOU_ITEMS),
      count: needsYouCount(items, now),
    };
  }

  /** Filter before the window's list cap so even a busy workspace can be read one project at a time. */
  waiting(projectId?: string): NeedsYouItem[] {
    const now = this.#now();
    return this.#items(now)
      .filter(
        (item) =>
          (projectId === undefined || item.projectId === projectId) &&
          !isSnoozed(item, now),
      )
      .sort(compareNeedsYou);
  }

  count(): number {
    return this.counts().count;
  }

  /** The count, and the same per project for the rail's tiles. */
  counts(): NeedsYouCounts {
    const now = this.#now();
    const items = this.#items(now);
    return {
      count: needsYouCount(items, now),
      byProject: needsYouByProject(items, now),
    };
  }

  /**
   * Answers the item `key` through its source, as answering in its run
   * does. False when it no longer waited.
   */
  answer(key: string, answer: NeedsYouAnswer): boolean {
    const found = this.#find(key);
    if (found === undefined) return false;
    const { item, source } = found;
    if (item.kind !== answer.kind)
      throw new RpcError('bad_request', 'That answer does not fit this item.');
    const words = answerWords(answer);
    this.#answering.set(key, words);
    let answered: boolean;
    try {
      answered = source.answer(item, answer);
    } finally {
      this.#answering.delete(key);
    }
    // A source that reported the change at once left it already.
    if (answered && this.#leave(key, 'answered', words)) this.#emit();
    return answered;
  }

  /** Marks items read or unread; returns how many changed. */
  markRead(
    target: { keys: readonly string[] } | { runId: string },
    read: boolean,
  ): number {
    const readAt = read ? this.#now().toISOString() : null;
    const open = isNull(needsYouState.doneAt);
    const unchanged = read
      ? isNull(needsYouState.readAt)
      : isNotNull(needsYouState.readAt);
    let changed = 0;
    const update = (where: SQL) => {
      changed += this.#db
        .update(needsYouState)
        .set({ readAt })
        .where(and(where, open, unchanged))
        .run().changes;
    };
    if ('runId' in target) update(eq(needsYouState.runId, target.runId));
    else
      for (const keys of chunks(target.keys))
        update(inArray(needsYouState.key, keys));
    if (changed > 0) this.#emit();
    return changed;
  }

  /**
   * Marks items done: they leave for the history. Refuses an item that
   * waits for an answer; skips those no longer waiting or done already.
   * Returns the keys it marked.
   */
  done(keys: readonly string[]): string[] {
    const rows = this.#rows(keys).filter((row) => row.doneAt === null);
    const blocking = rows.find((row) => needsAnswer(row.kind));
    if (blocking)
      throw new RpcError(
        'bad_request',
        `“${blocking.title}” waits for your answer, so it can’t be marked done.`,
      );
    const doneAt = this.#now().toISOString();
    this.#db.transaction(() => {
      for (const row of rows) {
        this.#db
          .update(needsYouState)
          .set({ doneAt })
          .where(eq(needsYouState.key, row.key))
          .run();
        this.#remember(row, 'done', null);
      }
    });
    if (rows.length > 0) this.#emit();
    return rows.map((row) => row.key);
  }

  /**
   * Undoes Done: items marked done that still wait come back, and the
   * history entry Done wrote goes. Returns how many came back.
   */
  undone(keys: readonly string[]): number {
    const rows = this.#rows(keys).filter((row) => row.doneAt !== null);
    this.#db.transaction(() => {
      for (const row of rows) {
        this.#db
          .update(needsYouState)
          .set({ doneAt: null })
          .where(eq(needsYouState.key, row.key))
          .run();
        const [entry] = this.#db
          .select({ id: needsYouHistory.id })
          .from(needsYouHistory)
          .where(
            and(
              eq(needsYouHistory.key, row.key),
              eq(needsYouHistory.outcome, 'done'),
            ),
          )
          .orderBy(desc(needsYouHistory.id))
          .limit(1)
          .all();
        if (entry)
          this.#db
            .delete(needsYouHistory)
            .where(eq(needsYouHistory.id, entry.id))
            .run();
      }
    });
    if (rows.length > 0) this.#emit();
    return rows.length;
  }

  /** What left Needs you, newest first, `limit` at a time. */
  history(
    before: number | undefined,
    limit: number,
  ): { entries: NeedsYouHistoryEntry[]; more: boolean } {
    const rows = this.#db
      .select()
      .from(needsYouHistory)
      .where(before === undefined ? undefined : lt(needsYouHistory.id, before))
      .orderBy(desc(needsYouHistory.id))
      .limit(limit + 1)
      .all();
    return {
      entries: rows.slice(0, limit),
      more: rows.length > limit,
    };
  }

  /** The current items with the user's state, done ones left out. */
  #items(now: Date): NeedsYouItem[] {
    const drafts = this.#sources.flatMap((source) => source.list(now));
    const state = new Map(
      this.#db
        .select()
        .from(needsYouState)
        .all()
        .map((row) => [row.key, row]),
    );
    const items: NeedsYouItem[] = [];
    for (const draft of drafts) {
      const row = state.get(draft.key);
      if (row?.doneAt) continue;
      items.push({
        ...draft,
        group: needsYouGroup(draft.kind),
        read: row?.readAt != null,
        snoozedUntil: row?.snoozedUntil ?? null,
      });
    }
    return items;
  }

  #find(
    key: string,
  ): { item: NeedsYouDraft; source: NeedsYouSource } | undefined {
    const now = this.#now();
    for (const source of this.#sources) {
      const item = source.find(key, now);
      if (item !== undefined) return { item, source };
    }
    return undefined;
  }

  #rows(keys: readonly string[]): StateRow[] {
    return chunks(keys).flatMap((part) =>
      this.#db
        .select()
        .from(needsYouState)
        .where(inArray(needsYouState.key, part))
        .all(),
    );
  }

  /**
   * Brings the stored rows of `scope` in line with its items now: new items
   * get a row, and those that left go to the history. True when any did.
   */
  #reconcile(scope: string, items: readonly NeedsYouDraft[]): boolean {
    return this.#db.transaction(() => {
      const rows = this.#db
        .select()
        .from(needsYouState)
        .where(eq(needsYouState.scope, scope))
        .all();
      return this.#apply(scope, items, rows);
    });
  }

  /** Every source's items against every row, as the host starts. */
  #reconcileAll(): void {
    this.#prune();
    const now = this.#now();
    const byScope = new Map<string, NeedsYouDraft[]>();
    for (const source of this.#sources)
      for (const item of source.list(now)) {
        const scope = source.scopeOf(item);
        byScope.set(scope, [...(byScope.get(scope) ?? []), item]);
      }
    this.#db.transaction(() => {
      const rows = new Map<string, StateRow[]>();
      for (const row of this.#db.select().from(needsYouState).all())
        rows.set(row.scope, [...(rows.get(row.scope) ?? []), row]);
      for (const scope of new Set([...byScope.keys(), ...rows.keys()]))
        this.#apply(scope, byScope.get(scope) ?? [], rows.get(scope) ?? []);
    });
  }

  #apply(
    scope: string,
    items: readonly NeedsYouDraft[],
    rows: readonly StateRow[],
  ): boolean {
    const known = new Set(rows.map((row) => row.key));
    const present = new Set(items.map((item) => item.key));
    let changed = false;
    for (const item of items) {
      if (known.has(item.key)) continue;
      this.#db
        .insert(needsYouState)
        .values({
          key: item.key,
          scope,
          kind: item.kind,
          projectId: item.projectId,
          runId: item.runId,
          title: item.title,
          waitingSince: item.waitingSince,
        })
        .run();
      changed = true;
    }
    for (const row of rows) {
      if (present.has(row.key)) continue;
      const words = this.#answering.get(row.key);
      // A done item went to the history when it was marked done.
      if (row.doneAt === null)
        this.#remember(
          row,
          words === undefined ? 'resolved' : 'answered',
          words ?? null,
        );
      this.#db
        .delete(needsYouState)
        .where(eq(needsYouState.key, row.key))
        .run();
      changed ||= row.doneAt === null;
    }
    return changed;
  }

  /** Takes item `key` out with `outcome`; false if it had left already. */
  #leave(
    key: string,
    outcome: NeedsYouOutcome,
    answer: string | null,
  ): boolean {
    const row = this.#rows([key])[0];
    if (row === undefined) return false;
    this.#db.transaction(() => {
      if (row.doneAt === null) this.#remember(row, outcome, answer);
      this.#db.delete(needsYouState).where(eq(needsYouState.key, key)).run();
    });
    return true;
  }

  #remember(
    row: StateRow,
    outcome: NeedsYouOutcome,
    answer: string | null,
  ): void {
    this.#db
      .insert(needsYouHistory)
      .values({
        key: row.key,
        kind: row.kind,
        projectId: row.projectId,
        runId: row.runId,
        title: row.title,
        outcome,
        answer,
        waitingSince: row.waitingSince,
        leftAt: this.#now().toISOString(),
      })
      .run();
    if (this.#now().getTime() - this.#prunedAt > PRUNE_EVERY_MS) this.#prune();
  }

  /** Forgets history older than `NEEDS_YOU_HISTORY_DAYS`. */
  #prune(): void {
    const now = this.#now().getTime();
    this.#prunedAt = now;
    const before = new Date(
      now - NEEDS_YOU_HISTORY_DAYS * DAY_MS,
    ).toISOString();
    this.#db
      .delete(needsYouHistory)
      .where(lt(needsYouHistory.leftAt, before))
      .run();
  }

  #emit(): void {
    if (this.#listeners.size === 0) return;
    const counts = this.counts();
    for (const listener of this.#listeners) listener(counts);
  }

  /** Stops the sources' timers. */
  close(): void {
    for (const source of this.#sources) source.close();
  }
}

/** An answer as the history shows it. */
function answerWords(answer: NeedsYouAnswer): string {
  if (answer.allow) return 'Allowed';
  const note = answer.message?.trim();
  return note ? `Denied: ${note}` : 'Denied';
}

function chunks(keys: readonly string[]): string[][] {
  const parts: string[][] = [];
  for (let at = 0; at < keys.length; at += KEYS_PER_QUERY)
    parts.push(keys.slice(at, at + KEYS_PER_QUERY));
  return parts;
}
