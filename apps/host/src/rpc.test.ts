import { describe, expect, it } from 'vitest';
import { health } from './health.ts';
import { handleRpcMessage, type RpcHandlers } from './rpc.ts';

const handlers: RpcHandlers = { health: () => health(new Date()) };

describe('handleRpcMessage', () => {
  it('keeps the request id on invalid requests', async () => {
    const response = await handleRpcMessage(
      JSON.stringify({ id: '7' }),
      handlers,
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
    );
    expect(response).toMatchObject({ error: { code: 'method_not_found' } });
  });

  it('turns a throwing handler into an internal error', async () => {
    const failing: RpcHandlers = {
      health: () => {
        throw new Error('boom');
      },
    };
    const response = await handleRpcMessage(
      JSON.stringify({ id: '9', method: 'health' }),
      failing,
    );
    expect(response).toMatchObject({
      id: '9',
      error: { code: 'internal_error' },
    });
  });
});
