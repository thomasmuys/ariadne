import type {
  AddedConnection,
  ConnectionNames,
  ConnectionSetup,
  HostEvent,
} from '@ariadne/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import type { HostConnectionState } from '../host-client.ts';
import {
  followConnectionNames,
  modelVia,
  nameOf,
  onConnectionNames,
  renameConnection,
  runConnectionChoices,
  useConnectionNames,
} from './connection-names.ts';

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A host whose `connections.list` answers wait until `answer` is called. */
function fakeHost() {
  const events: ((event: HostEvent) => void)[] = [];
  const states: ((state: HostConnectionState) => void)[] = [];
  const pending: ((setup: ConnectionSetup) => void)[] = [];
  const api = {
    onHostEvent: (listener: (event: HostEvent) => void) => {
      events.push(listener);
      return () => undefined;
    },
    onHostState: (listener: (state: HostConnectionState) => void) => {
      states.push(listener);
      return () => undefined;
    },
    getHostState: () =>
      Promise.resolve({ status: 'connecting' } as HostConnectionState),
    call: (() => new Promise((resolve) => pending.push(resolve))) as never,
  };
  return {
    api,
    connect: () =>
      states.forEach((s) => s({ status: 'connected' } as HostConnectionState)),
    emit: (names: ConnectionNames) =>
      events.forEach((e) =>
        e({
          type: 'event',
          event: 'connections.changed',
          data: { names, added: [] },
        }),
      ),
    answer: (
      at: number,
      names: ConnectionNames,
      added: AddedConnection[] = [],
    ) => pending[at]?.({ names, added }),
  };
}

afterEach(() => useConnectionNames({}));

describe('connection names', () => {
  it("names each connection by the user's name or its tool", () => {
    expect(nameOf('claude')).toBe('Claude Code');
    expect(modelVia('Claude Opus 5.5', 'claude')).toBe(
      'Claude Opus 5.5 · Claude Code',
    );
    let heard = 0;
    const stop = onConnectionNames(() => (heard += 1));
    useConnectionNames({ claude: 'Work Claude' });
    // The same names again change nothing.
    useConnectionNames({ claude: 'Work Claude' });
    stop();
    useConnectionNames({});
    expect(heard).toBe(1);
  });

  it('loads on connect, follows renames elsewhere, and drops older answers', async () => {
    const host = fakeHost();
    followConnectionNames(host.api, () => undefined);
    host.connect();
    // Renamed in another window before the first answer came.
    host.emit({ codex: 'Plus' });
    host.answer(0, {});
    await flush();
    expect(nameOf('codex')).toBe('Plus');

    host.connect();
    const renamed = renameConnection(host.api, 'claude', 'Mine');
    // Another window's rename is heard before this one's answer, which
    // holds both and wins.
    host.emit({ codex: 'Plus 2' });
    host.answer(2, { claude: 'Mine', codex: 'Plus 2' });
    await renamed;
    // The load sent before the rename answers last and is dropped.
    host.answer(1, {});
    await flush();
    expect(nameOf('claude')).toBe('Mine');
    expect(nameOf('codex')).toBe('Plus 2');
  });

  it('lists added connections after each agent’s own, and names a removed one by its tool', () => {
    useConnectionNames({ codex: 'Plus' }, [
      {
        id: 'claude-0a1b2c3d',
        harness: 'claude',
        name: 'Work',
        folder: '/w',
        own: true,
      },
    ]);
    expect(runConnectionChoices()).toEqual([
      { value: 'claude', text: 'Claude Code' },
      { value: 'claude-0a1b2c3d', text: 'Work' },
      { value: 'codex', text: 'Plus' },
      { value: 'gemini', text: 'Gemini CLI' },
      { value: 'antigravity', text: 'Antigravity CLI' },
      { value: 'copilot', text: 'Copilot CLI' },
    ]);
    expect(nameOf('claude-0a1b2c3d')).toBe('Work');
    expect(nameOf('codex-ffffffff')).toBe('Codex (removed)');
  });
});
