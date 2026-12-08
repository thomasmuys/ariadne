import { describe, expect, it } from 'vitest';
import {
  HealthResponse,
  hostSubprotocols,
  PROTOCOL_VERSION,
  RpcResponse,
  tokenFromSubprotocols,
} from './index.ts';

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

  it('rejects a response with both a result and an error', () => {
    const both = {
      type: 'response',
      id: '1',
      result: 1,
      error: { code: 'internal_error', message: 'x' },
    };
    expect(RpcResponse.safeParse(both).success).toBe(false);
  });

  it('round-trips the token through subprotocols', () => {
    const token = 'a'.repeat(43);
    const protocols = hostSubprotocols(token);
    expect(protocols[0]).toBe('ariadne.v1');
    expect(tokenFromSubprotocols(protocols)).toBe(token);
    expect(tokenFromSubprotocols(['ariadne.v1'])).toBeUndefined();
  });
});
