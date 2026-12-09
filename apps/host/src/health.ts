import {
  type AgentAccess,
  HealthResponse,
  PROTOCOL_VERSION,
} from '@ariadne/contracts';

export const HOST_VERSION = '0.0.0';

/** Builds the reply to a client's `health` call. */
export function health(
  startedAt: Date,
  version: string = HOST_VERSION,
  agentAccess?: AgentAccess,
): HealthResponse {
  return HealthResponse.parse({
    status: 'ok',
    protocolVersion: PROTOCOL_VERSION,
    hostVersion: version,
    startedAt: startedAt.toISOString(),
    ...(agentAccess ? { agentAccess } : {}),
  });
}

/** Says in a few words why the MCP server for agents could not start. */
export function agentAccessProblem(error: unknown, port: number): string {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  if (code === 'EADDRINUSE') return `port ${port} is in use`;
  if (code === 'EACCES') return `port ${port} is not allowed`;
  const message = error instanceof Error ? error.message.trim() : '';
  if (!message) return 'it could not start';
  return message.length > 200 ? `${message.slice(0, 199)}…` : message;
}
