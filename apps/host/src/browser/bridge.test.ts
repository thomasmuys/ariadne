import type { HostEvent } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { BrowserBridge } from './bridge.ts';

const QUICK = { list: 20, open: 20, read: 20, close: 20, mute: 20 };

/** A bridge whose sent requests land in `sent`, by connection. */
function bridge() {
  const sent: { connection: string; event: HostEvent }[] = [];
  const created = new BrowserBridge<string>(
    (connection, event) => sent.push({ connection, event }),
    QUICK,
  );
  const lastRequestId = () => {
    const event = sent.at(-1)?.event;
    return event?.event === 'browser.request' ? event.data.requestId : '';
  };
  return { bridge: created, sent, lastRequestId };
}

describe('BrowserBridge', () => {
  it('sends each request to the connection that serves last', async () => {
    const { bridge: tabs, sent, lastRequestId } = bridge();
    tabs.serve('first');
    tabs.serve('second');

    const answer = tabs.request({ kind: 'list' });
    const accepted = tabs.answer('second', lastRequestId(), {
      kind: 'tabs',
      tabs: [],
    });

    expect(sent.map((s) => s.connection)).toEqual(['second']);
    expect(accepted).toBe(true);
    await expect(answer).resolves.toEqual({ kind: 'tabs', tabs: [] });
  });

  it('takes no answer from another connection or twice', async () => {
    const { bridge: tabs, lastRequestId } = bridge();
    tabs.serve('app');
    const answer = tabs.request({ kind: 'close', id: 't' });
    const id = lastRequestId();

    expect(tabs.answer('stranger', id, { kind: 'closed' })).toBe(false);
    expect(tabs.answer('app', id, { kind: 'closed' })).toBe(true);
    expect(tabs.answer('app', id, { kind: 'closed' })).toBe(false);
    await expect(answer).resolves.toEqual({ kind: 'closed' });
  });

  it('turns an answer of the wrong kind into an error', async () => {
    const { bridge: tabs, lastRequestId } = bridge();
    tabs.serve('app');
    const answer = tabs.request({ kind: 'list' });

    tabs.answer('app', lastRequestId(), { kind: 'closed' });

    await expect(answer).resolves.toEqual({
      kind: 'error',
      message: 'Ariadne gave an answer of the wrong kind.',
    });
  });

  it('gives up on an app that does not answer in time', async () => {
    const { bridge: tabs, lastRequestId } = bridge();
    tabs.serve('app');

    const answer = await tabs.request({ kind: 'list' });

    expect(answer).toEqual({
      kind: 'error',
      message: 'Ariadne did not answer in time.',
    });
    expect(
      tabs.answer('app', lastRequestId(), { kind: 'tabs', tabs: [] }),
    ).toBe(false);
  });

  it('stops serving once the connection closes', async () => {
    const { bridge: tabs, sent } = bridge();
    tabs.serve('app');
    tabs.drop('app');

    const answer = await tabs.request({ kind: 'list' });

    expect(answer.kind).toBe('error');
    expect(sent).toEqual([]);
  });

  it('keeps serving when another connection closes', async () => {
    const { bridge: tabs, lastRequestId } = bridge();
    tabs.serve('app');
    const answer = tabs.request({ kind: 'list' });

    tabs.drop('other window');
    tabs.answer('app', lastRequestId(), { kind: 'tabs', tabs: [] });

    await expect(answer).resolves.toEqual({ kind: 'tabs', tabs: [] });
  });
});
