import { describe, expect, it } from 'vitest';
import { createForwarder, type AppDiagnostic } from './forward.ts';

describe('createForwarder', () => {
  it('sends at once while connected, and keeps the last 100 until then', async () => {
    const sent: AppDiagnostic[] = [];
    let connected = false;
    const forwarder = createForwarder({
      send: (entry) => {
        sent.push(entry);
        return Promise.reject(new Error('dropped quietly'));
      },
      connected: () => connected,
    });
    for (let n = 0; n < 120; n++)
      forwarder.logCall('warning', [`[updates] try ${n}`]);
    expect(sent).toEqual([]);
    connected = true;
    forwarder.flush();
    expect(sent).toHaveLength(100);
    expect(sent[0]?.message).toBe('[updates] try 20');
    forwarder.logCall('error', ['[main] failed', new Error('boom')]);
    expect(sent.at(-1)).toMatchObject({
      level: 'error',
      source: 'app',
      message: '[main] failed',
      details: { 'error.message': 'boom' },
    });
    await Promise.resolve();
  });
});
