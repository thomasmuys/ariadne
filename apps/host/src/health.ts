import { HealthResponse, PROTOCOL_VERSION } from '@ariadne/contracts';

export const HOST_VERSION = '0.0.0';

/** Builds the reply to a client's `health` call. */
export function health(startedAt: Date): HealthResponse {
  return HealthResponse.parse({
    status: 'ok',
    protocolVersion: PROTOCOL_VERSION,
    hostVersion: HOST_VERSION,
    startedAt: startedAt.toISOString(),
  });
}
