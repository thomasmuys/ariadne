import { record } from '../../acp/acp-protocol.ts';
import { count, modelName } from '../counts.ts';
import { pathText } from './claude-log.ts';
import { idText, logTime } from './fields.ts';
import {
  hasTable,
  type DatabasePart,
  type DatabaseReader,
} from './database-logs.ts';
import type { LogTurn } from './protocol.ts';

/*
 * Copilot CLI's session store (`<COPILOT_HOME or ~/.copilot>/session-store.db`,
 * checked on 1.0.125): SQLite, one row per model request in
 * `assistant_usage_events`, with its session (the id its ACP sessions go
 * by too), model and token counts, and the session's folder in `sessions`.
 * Input counts cached input inside it, as the CLI's own summary shows
 * ("1.2k (1.0k cached)") and ACP's usage defines it, and output counts
 * reasoning inside it.
 */

const ROWS = `
  SELECT e.id, e.session_id AS session, e.model, e.input_tokens AS input,
    e.output_tokens AS output, e.cache_read_tokens AS cacheRead,
    e.cache_write_tokens AS cacheWrite, e.reasoning_tokens AS reasoning,
    e.created_at AS at, e.event_id AS event, s.cwd
  FROM assistant_usage_events e LEFT JOIN sessions s ON s.id = e.session_id
  WHERE e.id >= ? ORDER BY e.id LIMIT ?`;

export const copilotStore: DatabaseReader = {
  end(db) {
    if (!hasTable(db, 'assistant_usage_events')) return 0;
    const row = record(
      db
        .prepare('SELECT max(id) + 1 AS next FROM assistant_usage_events')
        .get(),
    );
    return count(row['next']);
  },

  read(db, { from, limit }): DatabasePart {
    const part: DatabasePart = { turns: [], next: from, skipped: 0 };
    if (!hasTable(db, 'assistant_usage_events')) return part;
    for (const each of db.prepare(ROWS).all(from, limit)) {
      const row = record(each);
      part.next = Math.max(part.next, count(row['id']) + 1);
      const turn = copilotTurn(row);
      if (turn === 'skip') part.skipped += 1;
      else if (turn) part.turns.push(turn);
    }
    return part;
  },
};

function copilotTurn(
  row: Record<string, unknown>,
): LogTurn | 'skip' | undefined {
  const cacheRead = count(row['cacheRead']);
  const cacheWrite = count(row['cacheWrite']);
  const tokens = {
    // As ACP's usage counts it too: input holds the cache's reads and writes.
    input: Math.max(0, count(row['input']) - cacheRead - cacheWrite),
    cacheRead,
    cacheWrite,
    output: count(row['output']),
    reasoning: count(row['reasoning']),
  };
  if (Object.values(tokens).every((value) => value === 0)) return undefined;
  const session = idText(row['session']);
  const at = logTime(sqliteTime(row['at']));
  if (session === null || at === undefined) return 'skip';
  return {
    at,
    model: modelName(row['model']),
    sessionId: session,
    requestId: idText(row['event']) ?? `${session}#${count(row['id'])}`,
    cwd: pathText(row['cwd']),
    tokens,
  };
}

/** SQLite's own `datetime('now')` (UTC, no zone) as ISO; others as they are. */
function sqliteTime(value: unknown): unknown {
  return typeof value === 'string' &&
    /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(value)
    ? `${value.replace(' ', 'T')}Z`
    : value;
}
