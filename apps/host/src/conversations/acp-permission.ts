import { record } from '../acp/acp-protocol.ts';

/** Tool kinds that act on the computer: never one of Ariadne's tools. */
const ACTING_KINDS = new Set(['edit', 'delete', 'move', 'execute']);

/** Longest title read; Ariadne's own are far shorter. */
const MAX_TITLE_CHARS = 200;

/**
 * Which of Ariadne's tools a permission request is for, or undefined when
 * it is for anything else. Gemini CLI names the MCP server and tool in
 * `_meta`; other agents only in the call's title, which must then be one
 * of the forms agents name an MCP tool by, exactly, for a tool in `names`.
 * Everything the agent sends is untrusted, so nothing is matched loosely.
 */
export function ariadneTool(
  toolCall: Record<string, unknown>,
  server: string,
  names: ReadonlySet<string>,
): string | undefined {
  const kind = toolCall['kind'];
  if (typeof kind === 'string' && ACTING_KINDS.has(kind)) return undefined;
  const mcp = record(record(record(toolCall['_meta'])['gemini-cli'])['mcp']);
  if (mcp['server_name'] !== undefined || mcp['tool_name'] !== undefined) {
    const tool = mcp['tool_name'];
    return mcp['server_name'] === server &&
      typeof tool === 'string' &&
      names.has(tool)
      ? tool
      : undefined;
  }
  const title = toolCall['title'];
  if (typeof title !== 'string' || title.length > MAX_TITLE_CHARS)
    return undefined;
  const named = title.trim();
  for (const tool of names)
    if (titlesFor(server, tool).includes(named)) return tool;
  return undefined;
}

/** The titles an agent may give a call to MCP tool `tool` on `server`. */
function titlesFor(server: string, tool: string): string[] {
  return [
    `mcp(${server}/${tool})`,
    `${server}/${tool}`,
    `mcp_${server}_${tool}`,
    `mcp__${server}__${tool}`,
    `${tool} (${server} MCP Server)`,
  ];
}
