// @vitest-environment happy-dom
import type { ConnectionId, ConnectionStatus } from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  checkConnections,
  resetConnectionChecks,
} from '../../connection-checks.ts';
import type { Picker } from '../../picker/picker.ts';
import { createComposer } from './composer.ts';

const READY = { version: '1.0', account: null, problem: null, fixes: [] };

function statuses(
  changed: Partial<Record<ConnectionId, Partial<ConnectionStatus>>>,
): ConnectionStatus[] {
  return (['claude', 'codex', 'gemini', 'antigravity', 'local'] as const).map(
    (id) => ({
      ...READY,
      id,
      found: `/bin/${id}`,
      signedIn: true,
      ...changed[id],
    }),
  );
}

const MISSING_CODEX = {
  codex: {
    found: null,
    signedIn: null,
    problem: 'Codex is not installed on this computer.',
    fixes: [{ kind: 'install' as const, url: 'https://example.com/codex' }],
  },
};

function setUp() {
  const openConnection = vi.fn();
  const composer = createComposer({
    api: { call: () => Promise.reject(new Error('Not here')) },
    send: () => Promise.resolve(true),
    stop: () => {},
    open: () => {},
    undo: () => {},
    undoing: new Set(),
    label: 'Ask',
    openConnection,
  });
  document.body.replaceChildren(composer.element);
  const picker = composer.element.querySelector<Picker>('.chat-model')!;
  const note = composer.element.querySelector<HTMLElement>(
    '.chat-connection-note',
  )!;
  const check = (found: ConnectionStatus[]) =>
    checkConnections({ call: (() => Promise.resolve(found)) as never });
  const pick = (value: string) => {
    picker.value = value;
    picker.dispatchEvent(new Event('change'));
  };
  return { picker, note, check, pick, openConnection };
}

afterEach(() => resetConnectionChecks());

describe('the model picker and connection checks', () => {
  it('marks nothing until a check has answered', () => {
    const t = setUp();
    expect(t.picker.choices.map((c) => c.group)).not.toContainEqual(
      expect.stringContaining('·'),
    );
    expect(t.note.hidden).toBe(true);
  });

  it("heads a connection that can't answer with Settings' word for it", async () => {
    const t = setUp();
    await t.check(statuses(MISSING_CODEX));
    const codex = t.picker.choices.filter((c) => c.value.startsWith('codex:'));
    expect(codex[0]).toMatchObject({
      group: 'Codex · Not installed',
      title: 'Codex is not installed on this computer.',
    });
    // Still pickable: the user may be about to fix it.
    expect(codex[0]!.disabled).toBeUndefined();
    const claude = t.picker.choices.find((c) => c.value === '')!;
    expect(claude.group).toBe('Claude Code');
  });

  it('names the picked connection’s problem, with a way to its row in Settings', async () => {
    const t = setUp();
    await t.check(statuses(MISSING_CODEX));
    t.pick('codex:');
    expect(t.note.hidden).toBe(false);
    expect(t.note.textContent).toContain(
      'Codex is not installed on this computer.',
    );
    t.note.querySelector('button')!.click();
    expect(t.openConnection).toHaveBeenCalledWith('codex');

    t.pick('');
    expect(t.note.hidden).toBe(true);
  });

  it('follows a later check, keeping what is picked', async () => {
    const t = setUp();
    await t.check(statuses(MISSING_CODEX));
    t.pick('codex:');
    await t.check(
      statuses({
        codex: {
          signedIn: false,
          problem: 'Codex is not signed in.',
          fixes: [],
        },
      }),
    );
    expect(t.picker.value).toBe('codex:');
    expect(t.note.textContent).toContain('Codex is not signed in.');
    expect(t.picker.choices.find((c) => c.value === 'codex:')!.group).toBe(
      'Codex · Needs attention',
    );
    await t.check(statuses({}));
    expect(t.note.hidden).toBe(true);
  });

  it('drops a fixed problem once the keyboard leaves its button', async () => {
    const t = setUp();
    await t.check(statuses(MISSING_CODEX));
    t.pick('codex:');
    const fix = t.note.querySelector('button')!;
    fix.focus();
    await t.check(statuses({}));
    // Kept under the keyboard.
    expect(t.note.hidden).toBe(false);
    fix.blur();
    await Promise.resolve();
    expect(t.note.hidden).toBe(true);
  });
});
