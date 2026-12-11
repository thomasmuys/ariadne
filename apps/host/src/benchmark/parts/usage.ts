import type { UsageTool } from '@ariadne/contracts';
import type { WorkspaceDb } from '../../db/index.ts';

const TOOLS: readonly UsageTool[] = [
  'claude',
  'codex',
  'gemini',
  'antigravity',
];
const MODELS: Record<string, readonly string[]> = {
  claude: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'],
  codex: ['gpt-6-sol', 'gpt-6-astra'],
  gemini: ['gemini-3-pro'],
  antigravity: ['gemini-3-flash'],
};
const YEAR_MS = 365 * 86_400_000;
/** Turns in one session, as a long run takes. */
const SESSION_TURNS = 40;

/**
 * Model turns spread evenly over the year before `now`, oldest first, in
 * sessions of 40 turns that take turns between the tools. Written as rows
 * with one prepared statement: the triggers keep the sums per quarter of
 * an hour as the store's own writes do.
 */
export function seedUsage(db: WorkspaceDb, count: number, now: Date): void {
  const insert = db.$client.prepare(
    `INSERT INTO usage_entries (at, tool, model, connection, session_id, input, cache_read, cache_write, output, reasoning)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const step = YEAR_MS / Math.max(1, count);
  for (let at = 0; at < count; at++) {
    const session = Math.floor(at / SESSION_TURNS);
    const tool = TOOLS[session % TOOLS.length] ?? 'claude';
    const models = MODELS[tool] ?? [];
    insert.run(
      new Date(now.getTime() - YEAR_MS + at * step).toISOString(),
      tool,
      models[at % models.length] ?? null,
      tool,
      `benchmark-${session}`,
      800 + (at % 500),
      40_000 + (at % 9_000),
      1_500,
      600 + (at % 300),
      at % 200,
    );
  }
}
