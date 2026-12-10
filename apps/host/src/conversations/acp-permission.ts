import { record } from '../acp/acp-protocol.ts';

/** The kind agents give MCP tool calls; any other is one of their own. */
const MCP_KIND = 'other';

/** Longest title read; Ariadne's own are far shorter. */
const MAX_TITLE_CHARS = 200;

/**
 * Which of Ariadne's tools a tool call or permission request is for, or
 * undefined when it is for anything else. Gemini CLI names the MCP server
 * and tool in a permission request's `_meta`, and starts a call's id with
 * the tool's own name (`mcp_<server>_<tool>__`, 0.73) while its title shows
 * the arguments; other agents name it only in the title, which must then
 * be one of the forms agents name an MCP tool by, exactly, for a tool in
 * `names`. The server's name is new for each reply.
 * Everything the agent sends is untrusted, so nothing is matched loosely.
 * A call of another kind than MCP's is never Ariadne's, unless `onlyOurs`:
 * the agent was offered Ariadne's tools alone (Copilot CLI gives MCP
 * calls a kind it guesses from the tool's name, such as `edit`, and its
 * permission requests name the tool without its server).
 */
export function ariadneTool(
  toolCall: Record<string, unknown>,
  server: string,
  names: ReadonlySet<string>,
  onlyOurs = false,
): string | undefined {
  const kind = toolCall['kind'];
  if (!onlyOurs && kind !== undefined && kind !== MCP_KIND) return undefined;
  const mcp = record(record(record(toolCall['_meta'])['gemini-cli'])['mcp']);
  if (mcp['server_name'] !== undefined || mcp['tool_name'] !== undefined) {
    const tool = mcp['tool_name'];
    return mcp['server_name'] === server &&
      typeof tool === 'string' &&
      names.has(tool)
      ? tool
      : undefined;
  }
  const id = toolCall['toolCallId'];
  if (typeof id === 'string')
    for (const tool of names)
      if (id.startsWith(`mcp_${server}_${tool}__`)) return tool;
  return toolByTitle(toolCall['title'], server, names, onlyOurs);
}

/** The tool a call's title names exactly, or undefined. */
function toolByTitle(
  title: unknown,
  server: string,
  names: ReadonlySet<string>,
  onlyOurs: boolean,
): string | undefined {
  if (typeof title !== 'string' || title.length > MAX_TITLE_CHARS)
    return undefined;
  const named = title.trim();
  for (const tool of names)
    if (titlesFor(server, tool).includes(named)) return tool;
  // Copilot CLI's permission requests name the tool alone.
  if (onlyOurs && names.has(named)) return named;
  return undefined;
}

/** The titles an agent may give a call to MCP tool `tool` on `server`. */
function titlesFor(server: string, tool: string): string[] {
  return [
    `mcp(${server}/${tool})`,
    `${server}/${tool}`,
    `${server}-${tool}`,
    `mcp_${server}_${tool}`,
    `mcp__${server}__${tool}`,
    `${tool} (${server} MCP Server)`,
  ];
}
