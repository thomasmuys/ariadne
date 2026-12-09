import { describe, expect, it } from 'vitest';
import { health } from './health.ts';
import { handleRpcMessage, type RpcHandlers } from './rpc.ts';

const handlers = { health: () => health(new Date()) } as unknown as RpcHandlers;

describe('handleRpcMessage', () => {
  it('keeps the request id on invalid requests', async () => {
    const response = await handleRpcMessage(
      JSON.stringify({ id: '7' }),
      handlers,
      undefined,
    );
    expect(response).toMatchObject({
      id: '7',
      error: { code: 'invalid_request' },
    });
  });

  it('does not treat inherited object keys as methods', async () => {
    const response = await handleRpcMessage(
      JSON.stringify({ id: '8', method: 'toString' }),
      handlers,
      undefined,
    );
    expect(response).toMatchObject({ error: { code: 'method_not_found' } });
  });

  it('turns a throwing handler into an internal error', async () => {
    const failing = {
      health: () => {
        throw new Error('boom');
      },
    } as unknown as RpcHandlers;
    const response = await handleRpcMessage(
      JSON.stringify({ id: '9', method: 'health' }),
      failing,
      undefined,
    );
    expect(response).toMatchObject({
      id: '9',
      error: { code: 'internal_error' },
    });
  });
});
