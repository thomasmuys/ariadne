import {
  newerThan,
  type ProjectActivityEntry,
  type TaskActor,
} from '@ariadne/contracts';
import type { Statement } from 'better-sqlite3';
import type { WorkspaceDb } from '../db/index.ts';
import { RpcError } from '../rpc.ts';

/** Which entries one read takes: see `ActivityWindow` in `store.ts`. */
export interface Window {
  projectId: string;
  since: string | null;
  before: { at: string; id: string } | null;
  timeZone: string | undefined;
  utcOffsetMinutes: number | undefined;
  limit: number;
}

/** Keep the YYYY-MM-DD part of entry ids stable across clients. */
function localDay({ timeZone, utcOffsetMinutes }: Window) {
  if (timeZone === undefined && utcOffsetMinutes !== undefined) {
    const shift = utcOffsetMinutes * 60_000;
    return (at: string) =>
      new Date(Date.parse(at) + shift).toISOString().slice(0, 10);
  }
  try {
    const dates = new Intl.DateTimeFormat('sv-SE', { timeZone });
    return (at: string) => dates.format(Date.parse(at));
  } catch {
    throw new RpcError('bad_request', `Unknown time zone: ${timeZone}`);
  }
}

/**
 * The project's page versions, newest first. The index on `created_at` lets a read stop once it has
 * enough, however many versions are older.
 */
const VERSIONS_SQL = `
  SELECT v.page_id AS pageId, p.title AS title, v.author AS author,
    v.created_at AS at
  FROM page_versions v INDEXED BY page_versions_created
  JOIN live_pages p ON p.id = v.page_id
  WHERE p.project_id = @projectId AND (@upper IS NULL OR v.created_at < @upper)
  ORDER BY v.created_at DESC`;

interface VersionRow {
  pageId: string;
  title: string;
  author: 'user' | 'ai' | 'agent';
  at: string;
}

const PAGE_AUTHOR: Record<VersionRow['author'], TaskActor> = {
  user: { kind: 'user' },
  ai: { kind: 'assistant' },
  agent: { kind: 'agent', name: null, runId: null },
};

/** Newest first, ties by id, as the feed orders entries. */
export const byNewest = (a: ProjectActivityEntry, b: ProjectActivityEntry) =>
  newerThan(a, b) ? -1 : newerThan(b, a) ? 1 : 0;

/** Whether `entry` falls in the window's `since` and `before`. */
function inWindow(entry: ProjectActivityEntry, w: Window): boolean {
  return (
    (w.since === null || entry.at >= w.since) &&
    (w.before === null || newerThan(w.before, entry))
  );
}

/**
 * Pages changed in a project: one entry per page, author and day, at its
 * latest version that day, counting the versions. Versions arrive newest
 * first, so a day's entries are complete once an older day starts; the read
 * stops as soon as it holds `limit` of them or passes `since`.
 */
export class PageChanges {
  readonly #versions: Statement<[Record<string, unknown>]>;

  constructor(db: WorkspaceDb) {
    this.#versions = db.$client.prepare(VERSIONS_SQL);
  }

  read(w: Window): ProjectActivityEntry[] {
    const dayOf = localDay(w);
    // Re-read the cursor's whole day so a later edit keeps its group
    // out of older results. A local day can last longer than 24 hours.
    const upper = w.before
      ? new Date(Date.parse(w.before.at) + 48 * 60 * 60 * 1000).toISOString()
      : null;
    const found: ProjectActivityEntry[] = [];
    let day: string | undefined;
    let open = new Map<
      string,
      ProjectActivityEntry & { item: { versions: number } }
    >();
    const close = () => {
      found.push(
        ...[...open.values()].filter((e) => inWindow(e, w)).sort(byNewest),
      );
      open = new Map();
    };
    const rows = this.#versions.iterate({
      projectId: w.projectId,
      upper,
    }) as IterableIterator<VersionRow>;
    for (const row of rows) {
      const rowDay = dayOf(row.at);
      if (rowDay !== day) {
        close();
        // Every entry from here on is older than `since`.
        if (found.length >= w.limit || (w.since !== null && row.at < w.since))
          break;
        day = rowDay;
      }
      const id = `page:${row.pageId}:${row.author}:${rowDay}`;
      const entry = open.get(id);
      if (entry) entry.item.versions += 1;
      else
        open.set(id, {
          id,
          at: row.at,
          actor: PAGE_AUTHOR[row.author],
          item: {
            kind: 'page',
            pageId: row.pageId,
            title: row.title,
            versions: 1,
          },
        });
    }
    close();
    return found.slice(0, w.limit);
  }
}
