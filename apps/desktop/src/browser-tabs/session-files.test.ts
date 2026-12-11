import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

let dataDir = '';
vi.mock('electron', () => ({ app: { getPath: () => dataDir } }));

const { setUpTabSession } = await import('./session-files.ts');
const { GET_ON_START_CHANNEL, ON_START_CHANNEL, SET_ON_START_CHANNEL } =
  await import('./channels.ts');

type Handler = (event: unknown, value?: unknown) => unknown;

function setUp(dir = mkdtempSync(join(tmpdir(), 'tab-session-'))) {
  dataDir = dir;
  const handlers = new Map<string, Handler>();
  const broadcast: unknown[][] = [];
  const windows = {
    handle: (channel: string, handler: Handler) =>
      handlers.set(channel, handler),
    send: (...args: unknown[]) => broadcast.push(args),
  };
  const store = setUpTabSession(windows as never, (profile) => {
    if (profile === 'p-gone') throw new Error('No such profile');
  });
  const call = (channel: string, value?: unknown) =>
    handlers.get(channel)!({}, value);
  return { store, call, broadcast };
}

afterEach(() => rmSync(dataDir, { recursive: true, force: true }));

describe('the tabs’ files', () => {
  it('keeps the tabs, and reads the pinned tabs of older builds until then', () => {
    const t = setUp();
    expect(t.store().load()).toBeUndefined();
    const pinned = { tabs: [{ url: 'https://a.example/', profile: 'p-1' }] };
    writeFileSync(
      join(dataDir, 'browser-pinned-tabs.json'),
      JSON.stringify(pinned),
    );
    expect(t.store().load()).toEqual(pinned);
    const session = { tabs: [], active: -1 };
    t.store().save(session);
    expect(t.store().load()).toEqual(session);
    expect(t.store().known('p-1')).toBe(true);
    expect(t.store().known('p-gone')).toBe(false);
  });

  it('keeps On start and tells every window', () => {
    const t = setUp();
    expect(t.call(GET_ON_START_CHANNEL)).toBe('continue');
    expect(t.store().onStart()).toBe('continue');
    expect(() => t.call(SET_ON_START_CHANNEL, 'restore')).toThrow();
    t.call(SET_ON_START_CHANNEL, 'new-tab');
    expect(t.broadcast).toEqual([[ON_START_CHANNEL, 'new-tab']]);
    expect(t.store().onStart()).toBe('new-tab');
    // Read again from its file at the next start.
    expect(setUp(dataDir).call(GET_ON_START_CHANNEL)).toBe('new-tab');
  });
});
