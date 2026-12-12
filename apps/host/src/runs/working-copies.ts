import {
  COPY_PAGE_SIZE,
  CopyDays,
  isRunLive,
  type WorkingCopy,
} from '@ariadne/contracts';
import { and, desc, eq, isNotNull, lte } from 'drizzle-orm';
import type { WorkspaceDb } from '../db/index.ts';
import { agentRuns, projects, workspaceMeta } from '../db/schema.ts';
import { copyBytes, copyRoot, copyState } from './git/working-copy.ts';
import type { RunRecords, RunRow } from './records/records.ts';
import { thrownText } from './records/text.ts';
import type { RunReview } from './review/review.ts';
import { RunError } from './run-error.ts';

const DAYS_KEY = 'runs.copyDays';
const DAY = 86_400_000;

interface Options {
  db: WorkspaceDb;
  records: RunRecords;
  review: RunReview;
  worktrees: string | undefined;
  now(): Date;
}

function busy(row: Pick<RunRow, 'status'>): boolean {
  return (
    row.status === 'queued' || row.status === 'cloud' || isRunLive(row.status)
  );
}

/** Only copies recorded by the queue and cloud returns belong to Ariadne. */
export class WorkingCopies {
  readonly #options: Options;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #pass: Promise<void> = Promise.resolve();
  #closed = false;

  constructor(options: Options) {
    this.#options = options;
    if (options.worktrees) this.#schedule(5000);
  }

  days(): number {
    const row = this.#options.db
      .select()
      .from(workspaceMeta)
      .where(eq(workspaceMeta.key, DAYS_KEY))
      .get();
    return CopyDays.safeParse(Number(row?.value)).data ?? 0;
  }

  setDays(days: number): number {
    const value = String(CopyDays.parse(days));
    this.#options.db
      .insert(workspaceMeta)
      .values({ key: DAYS_KEY, value })
      .onConflictDoUpdate({ target: workspaceMeta.key, set: { value } })
      .run();
    this.#schedule(0);
    return days;
  }

  async list({
    id,
    offset = 0,
  }: { id?: string | undefined; offset?: number | undefined } = {}) {
    const rows = this.#options.db
      .select({ row: agentRuns, project: projects.name })
      .from(agentRuns)
      .leftJoin(projects, eq(agentRuns.projectId, projects.id))
      .where(
        and(
          isNotNull(agentRuns.worktree),
          id ? eq(agentRuns.id, id) : undefined,
        ),
      )
      .orderBy(desc(agentRuns.createdAt), desc(agentRuns.id))
      .limit(COPY_PAGE_SIZE + 1)
      .offset(offset)
      .all();
    const copies: WorkingCopy[] = [];
    for (const { row, project } of rows.slice(0, COPY_PAGE_SIZE)) {
      if (this.#closed) break;
      copies.push(await this.#describe(row, project));
    }
    return { copies, more: rows.length > COPY_PAGE_SIZE, days: this.days() };
  }

  async #describe(row: RunRow, project: string | null): Promise<WorkingCopy> {
    const copy: WorkingCopy = {
      id: row.id,
      title: row.title,
      branch: row.branch ?? '',
      project,
      path: row.worktree!,
      createdAt: row.createdAt,
      busy: busy(row),
      bytes: null,
      state: null,
      problem: null,
    };
    try {
      await copyRoot(row, this.#options.worktrees);
      copy.state = (await copyState(row)).state;
      copy.bytes = await copyBytes(copy.path);
    } catch (error) {
      copy.problem = thrownText(error);
    }
    return copy;
  }

  /** Agents never get the user's option to discard local edits. */
  remove(id: string, permission: 'local' | 'clean' | 'agent'): Promise<void> {
    return this.#options.review.removeCopy(id, permission);
  }

  async removeProject(id: string): Promise<void> {
    const rows = this.#options.db
      .select({
        id: agentRuns.id,
        branch: agentRuns.branch,
        status: agentRuns.status,
        where: agentRuns.where,
        worktree: agentRuns.worktree,
      })
      .from(agentRuns)
      .where(eq(agentRuns.projectId, id))
      .all();
    if (rows.some((row) => busy(row) && (row.branch || row.where === 'cloud')))
      throw new RunError(
        'Stop this project’s queued and cloud runs before deleting it.',
      );
    // Check ownership before removing the first copy. Removal checks again
    // under the same lock as Keep branch and Discard.
    const copies = rows.filter((row) => row.worktree);
    for (const { id } of copies)
      await copyRoot(
        this.#options.records.require(id),
        this.#options.worktrees,
      );
    for (const { id } of copies) await this.remove(id, 'local');
  }

  #schedule(delay: number): void {
    clearTimeout(this.#timer);
    if (this.#closed || !this.days()) return;
    this.#timer = setTimeout(() => {
      this.#pass = this.#pass
        .then(() => this.#clean())
        .catch((error: unknown) => {
          console.warn(
            '[runs] Could not clean up merged working copies',
            error,
          );
        });
    }, delay);
    this.#timer.unref();
  }

  async #clean(): Promise<void> {
    const days = this.days();
    if (!days) return;
    const cutoff = new Date(
      this.#options.now().getTime() - days * DAY,
    ).toISOString();
    // A changed setting has already scheduled its own pass.
    let again = true;
    try {
      const rows = this.#options.db
        .select({ id: agentRuns.id })
        .from(agentRuns)
        .where(
          and(isNotNull(agentRuns.worktree), lte(agentRuns.endedAt, cutoff)),
        )
        .all();
      for (const { id } of rows) {
        if (this.#closed || this.days() !== days) {
          again = false;
          return;
        }
        const row = this.#options.records.require(id);
        if (busy(row) || !row.worktree || !row.endedAt || row.endedAt > cutoff)
          continue;
        try {
          await this.#options.review.removeCopy(id, 'merged');
        } catch (error) {
          console.warn('[runs] Could not remove working copy', id, error);
        }
      }
    } finally {
      if (again) this.#schedule(60 * 60_000);
    }
  }

  async stop(): Promise<void> {
    this.#closed = true;
    clearTimeout(this.#timer);
    await this.#pass;
  }
}
