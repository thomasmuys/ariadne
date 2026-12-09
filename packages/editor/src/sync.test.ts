import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { fromBase64, toBase64, UpdateBatcher } from './sync.ts';

describe('base64', () => {
  it('round-trips bytes, including large ones', () => {
    const bytes = new Uint8Array(100_000).map((_, i) => i % 256);
    expect(fromBase64(toBase64(bytes))).toEqual(bytes);
  });
});

describe('UpdateBatcher', () => {
  it('sends many edits as one merged update', async () => {
    const doc = new Y.Doc();
    const sent: Uint8Array[] = [];
    const batcher = new UpdateBatcher(doc, async (u) => void sent.push(u), {
      delayMs: 1000,
    });
    doc.getText('t').insert(0, 'a');
    doc.getText('t').insert(1, 'b');
    doc.getText('t').insert(2, 'c');
    await batcher.flush();
    expect(sent).toHaveLength(1);

    const copy = new Y.Doc();
    Y.applyUpdate(copy, sent[0]!);
    expect(copy.getText('t').toString()).toBe('abc');
    batcher.destroy();
  });

  it('does not echo updates from the remote origin', async () => {
    const doc = new Y.Doc();
    const sent: Uint8Array[] = [];
    const remote = Symbol('host');
    const batcher = new UpdateBatcher(doc, async (u) => void sent.push(u), {
      remoteOrigin: remote,
    });
    const other = new Y.Doc();
    other.getText('t').insert(0, 'from host');
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(other), remote);
    await batcher.flush();
    expect(sent).toHaveLength(0);
    batcher.destroy();
  });

  it('keeps edits after a failed send and sends them next time', async () => {
    const doc = new Y.Doc();
    let fail = true;
    const sent: Uint8Array[] = [];
    const batcher = new UpdateBatcher(doc, async (u) => {
      if (fail) throw new Error('offline');
      sent.push(u);
    });
    doc.getText('t').insert(0, 'kept');
    await expect(batcher.flush()).rejects.toThrow('offline');
    expect(batcher.dirty).toBe(true);
    fail = false;
    await batcher.flush();
    const copy = new Y.Doc();
    Y.applyUpdate(copy, sent[0]!);
    expect(copy.getText('t').toString()).toBe('kept');
    batcher.destroy();
  });
});
