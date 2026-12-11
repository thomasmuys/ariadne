import type Database from 'better-sqlite3';
import { record } from '../../acp/acp-protocol.ts';
import { count, modelName } from '../counts.ts';
import {
  hasTable,
  type DatabasePart,
  type DatabaseReader,
} from './database-logs.ts';
import { idText, logTime } from './fields.ts';
import type { LogTurn } from './protocol.ts';
import {
  protoFields,
  protoMessage,
  protoNumber,
  protoNumbers,
  protoText,
  type ProtoField,
} from './proto.ts';

/*
 * Antigravity CLI's conversations
 * (`~/.gemini/antigravity-cli/conversations/<conversation>.db`): SQLite,
 * one row per model call in `gen_metadata`, its record in Protocol
 * Buffers with no published schema. The fields read here follow what
 * ccusage found (its `antigravity` adapter, 2026-11); they could not be
 * checked against the real CLI, which can't be installed where Ariadne is
 * built, so a record that doesn't fit is skipped and counted, never
 * guessed at. The file's name is the conversation, the id its ACP
 * sessions go by.
 *
 *   gen_metadata.data: 1 call { 3 model number, 4 usage, 9 info { 4 time },
 *     19 or 21 model name }, 2 the steps it made
 *   usage: 2 input, 3 output with thoughts, 4 cache written, 5 cache read,
 *     7 message id, 9 thoughts, 10 visible output, 11 response id
 *   time: 1 seconds, 2 nanoseconds (as google.protobuf.Timestamp)
 *
 * Newer versions leave a call's time out; the step it made has one
 * (`steps.metadata`: 8 or 1), and the conversation's start
 * (`trajectory_metadata_blob.data`: 2) stands in last.
 */

/** Longest record read: a call's record is a few hundred bytes. */
const MAX_RECORD_BYTES = 1024 * 1024;
/** Most calls at the end read again for usage that may still come. */
const MAX_WAITING = 5;

export const antigravityStore: DatabaseReader = {
  end(db) {
    if (!hasTable(db, 'gen_metadata')) return 0;
    const row = record(
      db.prepare('SELECT max(idx) + 1 AS next FROM gen_metadata').get(),
    );
    return count(row['next']);
  },

  read(db, { from, limit, file }): DatabasePart {
    const part: DatabasePart = { turns: [], next: from, skipped: 0 };
    if (!hasTable(db, 'gen_metadata')) return part;
    const times = callTimes(db);
    const rows = db
      .prepare(
        'SELECT idx, data FROM gen_metadata WHERE idx >= ? ORDER BY idx LIMIT ?',
      )
      .all(from, limit);
    /** The first of the last calls with no usage yet, if any. */
    let waiting: number | undefined;
    for (const each of rows) {
      const row = record(each);
      const idx = count(row['idx']);
      part.next = Math.max(part.next, idx + 1);
      const turn = callTurn(row['data'], { idx, conversation: file, times });
      if (turn === 'skip') part.skipped += 1;
      else if (turn) part.turns.push(turn);
      waiting = turn === undefined ? (waiting ?? idx) : undefined;
    }
    // The last calls may still be running and get their usage later: they
    // are read again next time (a few at most), and kept once.
    if (waiting !== undefined && rows.length < limit)
      part.next = Math.max(waiting, part.next - MAX_WAITING, from);
    return part;
  },
};

interface CallContext {
  idx: number;
  conversation: string;
  times: CallTimes;
}

function callTurn(
  data: unknown,
  { idx, conversation, times }: CallContext,
): LogTurn | 'skip' | undefined {
  if (!(data instanceof Uint8Array) || data.length > MAX_RECORD_BYTES)
    return 'skip';
  const root = protoFields(data);
  const call = root && protoMessage(root, 1);
  if (!root || !call) return 'skip';
  const usage = protoMessage(call, 4);
  if (!usage) return undefined;
  const tokens = usageTokens(usage);
  if (Object.values(tokens).every((value) => value === 0)) return undefined;
  const at = logTime(
    timeOf(protoMessage(protoMessage(call, 9) ?? [], 4)) ??
      times.step(protoNumbers(root, 2)) ??
      times.started(),
  );
  const session = idText(conversation);
  if (at === undefined || session === null) return 'skip';
  return {
    at,
    model: callModel(call),
    sessionId: session,
    requestId:
      idText(protoText(usage, 11)) ??
      idText(protoText(usage, 7)) ??
      `${session}#${idx}`,
    cwd: null,
    tokens,
  };
}

function usageTokens(usage: readonly ProtoField[]) {
  const reasoning = count(protoNumber(usage, 9));
  return {
    input: count(protoNumber(usage, 2)),
    cacheRead: count(protoNumber(usage, 5)),
    cacheWrite: count(protoNumber(usage, 4)),
    // Thoughts are billed as output: counted inside it and on their own.
    output: Math.max(
      count(protoNumber(usage, 3)),
      count(protoNumber(usage, 10)) + reasoning,
    ),
    reasoning,
  };
}

/**
 * The model a call names, as the app shows it ("Gemini 3.6 Flash (High)",
 * "Gemini 3 Pro Thinking") made into the model's id ("gemini-3.6-flash",
 * "gemini-3-pro"), which prices know: the effort is a setting, not
 * another model. Null when it names none, since its model numbers are
 * internal.
 */
function callModel(call: readonly ProtoField[]): string | null {
  const name = modelName(protoText(call, 19) ?? protoText(call, 21));
  if (name === null) return null;
  const words = name.toLowerCase().split('(')[0]?.trim().split(/\s+/) ?? [];
  if (words.length > 1 && words.at(-1) === 'thinking') words.pop();
  return words.join('-') || null;
}

/** A `google.protobuf.Timestamp` as ISO, if it is one. */
function timeOf(fields: readonly ProtoField[] | null): string | undefined {
  const seconds = fields ? protoNumber(fields, 1) : undefined;
  if (!fields || !seconds) return undefined;
  const nanos = Math.min(count(protoNumber(fields, 2)), 999_999_999);
  const date = new Date(seconds * 1000 + Math.floor(nanos / 1e6));
  // A broken record can hold any number, past any date there is.
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

interface CallTimes {
  /** The time of the first of `steps` that has one. */
  step(steps: readonly number[]): string | undefined;
  /** When the conversation started. */
  started(): string | undefined;
}

/** Where a call's time comes from when its own record has none. */
function callTimes(db: Database.Database): CallTimes {
  const steps = hasTable(db, 'steps')
    ? db.prepare('SELECT metadata FROM steps WHERE idx = ?')
    : undefined;
  let start: { time: string | undefined } | undefined;
  return {
    step(indexes) {
      if (!steps) return undefined;
      for (const idx of indexes.slice(0, 8)) {
        const metadata = record(steps.get(idx))['metadata'];
        if (!(metadata instanceof Uint8Array)) continue;
        if (metadata.length > MAX_RECORD_BYTES) continue;
        const fields = protoFields(metadata);
        if (!fields) continue;
        const time =
          timeOf(protoMessage(fields, 8)) ?? timeOf(protoMessage(fields, 1));
        if (time) return time;
      }
      return undefined;
    },
    started() {
      start ??= { time: conversationStart(db) };
      return start.time;
    },
  };
}

function conversationStart(db: Database.Database): string | undefined {
  if (!hasTable(db, 'trajectory_metadata_blob')) return undefined;
  const data = record(
    db
      .prepare(
        'SELECT data FROM trajectory_metadata_blob ORDER BY rowid LIMIT 1',
      )
      .get(),
  )['data'];
  if (!(data instanceof Uint8Array) || data.length > MAX_RECORD_BYTES)
    return undefined;
  const fields = protoFields(data);
  return fields ? timeOf(protoMessage(fields, 2)) : undefined;
}
