import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

/**
 * Runs around every tool call: `run` does the call, and what the hook
 * returns is the answer. Tool handlers that write are synchronous, so the
 * store holds exactly that call's change between before and after `run`;
 * only mail's, which wait on the mail server, answer later (see
 * `conversations/mail-changes.ts`).
 */
export type ToolHook = <R>(name: string, args: unknown, run: () => R) => R;

/** Puts `around` in front of every tool registered on `server` from now on. */
export function hookTools(server: McpServer, around: ToolHook): void {
  const register = server.registerTool.bind(server);
  type Callback = (...args: unknown[]) => unknown;
  // The SDK types each callback by its schema; the hook passes any through.
  server.registerTool = ((name: string, config: never, callback: Callback) =>
    register(name, config, ((...args: unknown[]) =>
      around(name, args[0], () => callback(...args))) as never)) as never;
}
