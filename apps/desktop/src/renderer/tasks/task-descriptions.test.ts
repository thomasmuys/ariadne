import type { HostEvent } from '@ariadne/contracts';
import { fromBase64, toBase64 } from '@ariadne/editor';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { createTaskDescriptions } from './task-descriptions.ts';
import type { SaveState } from '../view-head.ts';

const A = '00000000-0000-4000-8000-000000000001';
const B = '00000000-0000-4000-8000-000000000002';

/** A fake host that stores descriptions the way the real one does. */
function setup() {
  const stored = new Map<string, Y.Doc>();
  const listeners = new Set<(event: HostEvent) => void>();
  const calls: string[] = [];
  let failing = false;
  let loadGate: Promise<void> | undefined;
  const states: SaveState[] = [];
  const errors: unknown[] = [];
  /** The documents shown, newest last. */
  const shown: Y.Doc[] = [];
  const docOf = (id: string) => {
    if (!stored.has(id)) stored.set(id, new Y.Doc());
    return stored.get(id)!;
  };
  const api = {
    call: async (method: string, params?: unknown) => {
      calls.push(method);
      const p = params as { id: string; update: string };
      if (method === 'tasks.load') {
        // The host reads the state at once; the answer may take a while.
        const state = toBase64(Y.encodeStateAsUpdate(docOf(p.id)));
        await loadGate;
        return { state };
      }
      if (method === 'tasks.update') {
        if (failing) throw new Error('host gone');
        Y.applyUpdate(docOf(p.id), fromBase64(p.update));
        return { updatedAt: '2026-12-09T00:00:00.000Z' };
      }
      throw new Error(`unexpected ${method}`);
    },
    onHostEvent: (listener: (event: HostEvent) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const descriptions = createTaskDescriptions({
    api: api as never,
    mountEditor: (doc) => {
      shown.push(doc);
      return {
        destroy: () => shown.splice(shown.indexOf(doc), 1),
        focus: () => {},
        applyAiUpdate: (update) => Y.applyUpdate(doc, update),
      };
    },
    onSaveState: (state) => states.push(state),
    onError: (error) => errors.push(error),
    retryMs: 1000,
  });
  /** Another client edits a description: the host stores it and tells us. */
  const editElsewhere = (id: string, text: string, tell = true) => {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(docOf(id)));
    let update: Uint8Array | undefined;
    doc.on('update', (u: Uint8Array) => (update = u));
    doc.getText('t').insert(doc.getText('t').length, text);
    Y.applyUpdate(docOf(id), update!);
    if (!tell) return;
    for (const listener of listeners) {
      listener({
        type: 'event',
        event: 'task.updated',
        data: { id, update: toBase64(update!) },
      });
    }
  };
  return {
    descriptions,
    stored: (id: string) => docOf(id).getText('t').toString(),
    shown,
    text: () => shown.at(-1)!.getText('t'),
    calls,
    states,
    errors,
    editElsewhere,
    setFailing: (value: boolean) => (failing = value),
    holdLoads: () => {
      let release = () => {};
      loadGate = new Promise((resolve) => (release = resolve));
      return () => {
        loadGate = undefined;
        release();
      };
    },
  };
}

beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }));
afterEach(() => vi.useRealTimers());

describe('task descriptions', () => {
  it('saves typed text in batches with tasks.update', async () => {
    const t = setup();
    await t.descriptions.open(A);
    expect(t.descriptions.openId).toBe(A);
    t.text().insert(0, 'Hello');
    t.text().insert(5, ' there');
    expect(t.states.at(-1)).toBe('pending');
    await vi.advanceTimersByTimeAsync(500);
    expect(t.calls.filter((c) => c === 'tasks.update')).toHaveLength(1);
    expect(t.stored(A)).toBe('Hello there');
    expect(t.states.at(-1)).toBe('saved');
  });

  it('merges in changes made elsewhere without sending them back', async () => {
    const t = setup();
    await t.descriptions.open(A);
    t.editElsewhere(A, 'From the other window');
    expect(t.text().toString()).toBe('From the other window');
    await vi.advanceTimersByTimeAsync(500);
    expect(t.calls).not.toContain('tasks.update');
  });

  it('keeps changes that arrive while the description loads', async () => {
    const t = setup();
    t.editElsewhere(A, 'Stored. ', false);
    const release = t.holdLoads();
    const opening = t.descriptions.open(A);
    await vi.advanceTimersByTimeAsync(0);
    // Newer than the state the host already read for the load.
    t.editElsewhere(A, 'Late.');
    release();
    await opening;
    expect(t.text().toString()).toBe('Stored. Late.');
  });

  it('saves the open description when another task opens', async () => {
    const t = setup();
    await t.descriptions.open(A);
    t.text().insert(0, 'For A');
    await t.descriptions.open(B);
    expect(t.stored(A)).toBe('For A');
    expect(t.descriptions.openId).toBe(B);
    expect(t.shown).toHaveLength(1);
  });

  it('keeps edits the host could not take and sends them later', async () => {
    const t = setup();
    await t.descriptions.open(A);
    t.text().insert(0, 'Keep me');
    t.setFailing(true);
    await t.descriptions.close();
    expect(t.stored(A)).toBe('');
    t.setFailing(false);
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.stored(A)).toBe('Keep me');
    expect(await t.descriptions.saveNow()).toBe(true);
  });

  it('reopens the kept copy instead of losing unsent edits', async () => {
    const t = setup();
    await t.descriptions.open(A);
    t.text().insert(0, 'Unsent');
    t.setFailing(true);
    await t.descriptions.close();
    await t.descriptions.open(A);
    expect(t.text().toString()).toBe('Unsent');
    expect(t.states.at(-1)).toBe('pending');
  });

  it('reports a failed save until it gets through', async () => {
    const t = setup();
    await t.descriptions.open(A);
    t.text().insert(0, 'x');
    t.setFailing(true);
    expect(await t.descriptions.saveNow()).toBe(false);
    expect(t.states.at(-1)).toBe('failed');
    t.setFailing(false);
    expect(await t.descriptions.saveNow()).toBe(true);
    expect(t.states.at(-1)).toBe('saved');
  });

  it('catches up after a reconnect', async () => {
    const t = setup();
    await t.descriptions.open(A);
    t.text().insert(0, 'Mine. ');
    await vi.advanceTimersByTimeAsync(500);
    // Changed while this window was cut off, so no event arrived.
    t.editElsewhere(A, 'While away.', false);
    await t.descriptions.catchUp();
    expect(t.text().toString()).toBe('Mine. While away.');
  });

  it('drops a deleted task, open or not', async () => {
    const t = setup();
    await t.descriptions.open(A);
    t.text().insert(0, 'Gone');
    t.descriptions.forget(A);
    expect(t.descriptions.openId).toBeUndefined();
    expect(t.shown).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.calls).not.toContain('tasks.update');
  });

  it('lets the newer of two quick opens win', async () => {
    const t = setup();
    const release = t.holdLoads();
    const first = t.descriptions.open(A);
    const second = t.descriptions.open(B);
    release();
    await Promise.all([first, second]);
    expect(t.descriptions.openId).toBe(B);
    expect(t.shown).toHaveLength(1);
  });

  it('does not show a description the user left while it loaded', async () => {
    const t = setup();
    const release = t.holdLoads();
    const opening = t.descriptions.open(A);
    await t.descriptions.close();
    release();
    await opening;
    expect(t.descriptions.openId).toBeUndefined();
    expect(t.shown).toHaveLength(0);
  });
});
