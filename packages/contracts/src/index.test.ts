import { describe, expect, it } from 'vitest';
import { HealthResponse, PROTOCOL_VERSION, RpcResponse } from './index.ts';

describe('contracts', () => {
  it('accepts a valid health response', () => {
    const parsed = HealthResponse.parse({
      status: 'ok',
      protocolVersion: PROTOCOL_VERSION,
      hostVersion: '0.0.0',
      startedAt: '2026-12-08T20:00:00Z',
    });
    expect(parsed.status).toBe('ok');
  });

  it('rejects a response without a result or an error', () => {
    expect(RpcResponse.safeParse({ id: '1' }).success).toBe(false);
  });
});
