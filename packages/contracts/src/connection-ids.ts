import { z } from 'zod';

/**
 * The agent a run uses: its harness. `gemini`, `antigravity` and `copilot`
 * speak the Agent Client Protocol (ACP).
 */
export const RunHarness = z.enum([
  'claude',
  'codex',
  'gemini',
  'antigravity',
  'copilot',
]);
export type RunHarness = z.infer<typeof RunHarness>;

/*
 * Connections (see `connections.ts`) are named by these ids. Every tool has
 * a default connection, whose id is the harness's and which uses the tool's
 * own sign-in folder; the local server's is `local`. Claude Code, Codex and
 * Gemini CLI can have added connections too, each with a sign-in folder of
 * its own.
 */
export const DefaultConnectionId = z.enum([...RunHarness.options, 'local']);
export type DefaultConnectionId = z.infer<typeof DefaultConnectionId>;

/** The tools that keep their sign-in in a folder Ariadne can choose. */
export const FolderHarness = z.enum(['claude', 'codex', 'gemini']);
export type FolderHarness = z.infer<typeof FolderHarness>;

/**
 * The variable that tells each tool where its sign-in folder is. Gemini CLI
 * makes its `.gemini` folder inside it.
 */
export const SIGN_IN_FOLDER_VARIABLES: Record<FolderHarness, string> = {
  claude: 'CLAUDE_CONFIG_DIR',
  codex: 'CODEX_HOME',
  gemini: 'GEMINI_CLI_HOME',
};

/** An added connection's id: its harness and a short random part. */
export const AddedConnectionId = z.templateLiteral([
  FolderHarness,
  '-',
  z.string().regex(/^[a-z0-9]{8}$/),
]);
export type AddedConnectionId = z.infer<typeof AddedConnectionId>;

/**
 * Any connection. A stored model choice's `provider` is a default one; a
 * choice on an added one names it in `connection` too.
 */
export const ConnectionId = z.union([DefaultConnectionId, AddedConnectionId]);
export type ConnectionId = z.infer<typeof ConnectionId>;

/** Whether `id` is an added connection, with a sign-in folder of its own. */
export function isAddedConnection(id: string): id is AddedConnectionId {
  return AddedConnectionId.safeParse(id).success;
}

/** The tool a connection runs: its harness, or `local`. */
export function connectionHarness(id: ConnectionId): DefaultConnectionId {
  return isAddedConnection(id) ? FolderHarness.parse(id.split('-')[0]) : id;
}
