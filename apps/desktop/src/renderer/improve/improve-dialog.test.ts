// @vitest-environment happy-dom
import type { AgentRun, HostEvent, ImproveStatus } from '@ariadne/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HostConnectionState } from '../../host-client.ts';
import { createImprove, IMPROVE_AGENT_KEY } from './improve-dialog.ts';
import type { Picker } from '../picker/picker.ts';

const PROJECT = '00000000-0000-4000-8000-0000000000a1';
const SOURCE = '/home/thomas/code/ariadne';
const RUN = { id: '00000000-0000-4000-8000-0000000000b1' } as AgentRun;

const settle = () => new Promise((resolve) => setTimeout(resolve));

const CONNECTED = {
  status: 'connected',
  health: {
    status: 'ok',
    protocolVersion: 1,
    hostVersion: '0.0.0',
    startedAt: '2026-12-10T08:00:00.000Z',
  },
} satisfies HostConnectionState;

function setup(
  first: ImproveStatus,
  hostState: HostConnectionState = CONNECTED,
) {
  document.body.innerHTML = '<button id="opener">Improve</button>';
  let status = first;
  let hostEvent: (event: HostEvent) => void = () => undefined;
  let hostStateListener: (state: HostConnectionState) => void = () => undefined;
  let refuse: Error | undefined;
  /** Answers to `improve.status` held back until released. */
  const held: (() => void)[] = [];
  let hold = false;
  let startHeld = false;
  const calls: { method: string; params: unknown }[] = [];
  const api = {
    call: vi.fn((method: string, params?: unknown) => {
      calls.push({ method, params });
      if (method === 'improve.setFolder') {
        status = { projectId: PROJECT, folder: SOURCE };
        return Promise.resolve(status);
      }
      if (method === 'improve.start') {
        if (startHeld)
          return new Promise((resolve) =>
            held.push(() => resolve({ task: {}, run: RUN })),
          );
        return refuse
          ? Promise.reject(refuse)
          : Promise.resolve({ task: {}, run: RUN });
      }
      const answer = status;
      if (!hold) return Promise.resolve(answer);
      return new Promise((resolve) => held.push(() => resolve(answer)));
    }),
    onHostEvent: (listener: (event: HostEvent) => void) => {
      hostEvent = listener;
      return () => undefined;
    },
    getHostState: () => Promise.resolve(hostState),
    onHostState: (listener: (state: HostConnectionState) => void) => {
      hostStateListener = listener;
      return () => undefined;
    },
    pickFolders: vi.fn(() => Promise.resolve([SOURCE])),
  };
  const opened: AgentRun[] = [];
  const changed = vi.fn();
  const improve = createImprove({
    api: api as never,
    openRun: (run) => opened.push(run),
    changed,
    commands: { add: () => undefined },
    connected: () => true,
  });
  const dialog = document.querySelector<HTMLElement>('.improve-backdrop')!;
  const idea = dialog.querySelector<HTMLTextAreaElement>('.improve-idea')!;
  const named = (name: string) =>
    [...dialog.querySelectorAll('button')].find((b) => b.textContent === name)!;
  const open = () => {
    document.querySelector<HTMLElement>('#opener')!.focus();
    improve.open();
  };
  return {
    improve,
    api,
    calls,
    dialog,
    idea,
    named,
    open,
    opened,
    changed,
    setStatus: (next: ImproveStatus) => (status = next),
    refuse: (error: Error) => (refuse = error),
    fire: (event: HostEvent) => hostEvent(event),
    setHostState: (state: HostConnectionState) => hostStateListener(state),
    holdStatus: () => (hold = true),
    holdStart: () => (startHeld = true),
    release: () => held.splice(0).forEach((resolve) => resolve()),
  };
}

beforeEach(() => localStorage.clear());

describe('Improve Ariadne', () => {
  it('waits for the host connection before asking for the status', async () => {
    const t = setup(
      { projectId: PROJECT, folder: SOURCE },
      {
        status: 'connecting',
      },
    );
    await settle();
    t.open();
    await settle();
    expect(t.calls).toEqual([]);

    t.setHostState(CONNECTED);
    await settle();
    expect(t.calls.map((c) => c.method)).toEqual(['improve.status']);
    expect(t.improve.isAriadne(PROJECT)).toBe(true);
  });

  it('asks for the source folder first, then starts from there', async () => {
    const t = setup({ projectId: null, folder: null });
    await settle();
    t.open();
    expect(t.dialog.hidden).toBe(false);
    expect(document.activeElement).toBe(t.named('Choose folder…'));
    expect(t.dialog.textContent).toContain('Not chosen yet.');

    t.idea.value = 'Faster search';
    t.idea.dispatchEvent(new Event('input'));
    t.named('Start').click();
    expect(t.calls.some((c) => c.method === 'improve.start')).toBe(false);
    expect(t.dialog.querySelector('.improve-error')!.textContent).toContain(
      'Choose the folder',
    );

    t.named('Choose folder…').click();
    await settle();
    expect(t.calls).toContainEqual({
      method: 'improve.setFolder',
      params: { path: SOURCE },
    });
    expect(t.dialog.textContent).toContain(SOURCE);
    expect(t.named('Change…')).toBeDefined();
    expect(t.improve.isAriadne(PROJECT)).toBe(true);
    // The home redraws with the new project's button.
    expect(t.changed).toHaveBeenCalled();
    expect(document.activeElement).toBe(t.idea);
  });

  it('starts a run with the chosen agent and opens it', async () => {
    const t = setup({ projectId: PROJECT, folder: SOURCE });
    await settle();
    t.open();
    expect(document.activeElement).toBe(t.idea);
    expect(t.named('Start').getAttribute('aria-disabled')).toBe('true');

    t.idea.value = '  Show word counts  ';
    t.idea.dispatchEvent(new Event('input'));
    t.dialog.querySelector<Picker>('.improve-agent')!.value = 'codex';
    t.idea.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true }),
    );
    await settle();
    expect(t.calls).toContainEqual({
      method: 'improve.start',
      params: { idea: 'Show word counts', harness: 'codex' },
    });
    expect(t.opened).toEqual([RUN]);
    expect(t.dialog.hidden).toBe(true);
    expect(t.idea.value).toBe('');
    expect(localStorage.getItem(IMPROVE_AGENT_KEY)).toBe('codex');

    // Next time the same agent is picked.
    t.open();
    expect(t.dialog.querySelector<Picker>('.improve-agent')!.value).toBe(
      'codex',
    );
  });

  it('keeps the idea and says why when the run cannot start', async () => {
    const t = setup({ projectId: PROJECT, folder: SOURCE });
    await settle();
    t.open();
    t.refuse(new Error('That folder is not a Git repository'));
    t.idea.value = 'Faster search';
    t.idea.dispatchEvent(new Event('input'));
    t.named('Start').click();
    await settle();
    expect(t.dialog.hidden).toBe(false);
    expect(t.idea.value).toBe('Faster search');
    expect(t.dialog.querySelector('.improve-error')!.textContent).toContain(
      'not a Git repository',
    );
    expect(t.opened).toEqual([]);
  });

  it('stays open while a start is on its way', async () => {
    const t = setup({ projectId: PROJECT, folder: SOURCE });
    await settle();
    t.open();
    t.holdStart();
    t.idea.value = 'Faster search';
    t.idea.dispatchEvent(new Event('input'));
    t.named('Start').click();
    expect(t.named('Starting…').getAttribute('aria-disabled')).toBe('true');
    t.idea.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    t.named('Cancel').click();
    expect(t.dialog.hidden).toBe(false);
    t.release();
    await settle();
    expect(t.dialog.hidden).toBe(true);
    expect(t.opened).toEqual([RUN]);
  });

  it('closes on Escape and gives the keyboard back', async () => {
    const t = setup({ projectId: PROJECT, folder: SOURCE });
    await settle();
    const opener = document.querySelector<HTMLElement>('#opener')!;
    t.open();
    t.idea.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    expect(t.dialog.hidden).toBe(true);
    expect(document.activeElement).toBe(opener);
  });

  it('forgets the project once the host says it is gone', async () => {
    const t = setup({ projectId: PROJECT, folder: SOURCE });
    await settle();
    expect(t.improve.isAriadne(PROJECT)).toBe(true);
    t.setStatus({ projectId: null, folder: null });
    t.fire({ type: 'event', event: 'projects.changed', data: {} });
    await settle();
    expect(t.improve.isAriadne(PROJECT)).toBe(false);
  });

  it('drops an older status answer that lands after a newer one', async () => {
    const t = setup({ projectId: PROJECT, folder: SOURCE });
    await settle();
    t.holdStatus();
    t.setStatus({ projectId: null, folder: null });
    t.fire({ type: 'event', event: 'projects.changed', data: {} });
    // The folder is chosen again before the old answer comes.
    t.open();
    t.named('Change…').click();
    await settle();
    t.release();
    await settle();
    expect(t.improve.isAriadne(PROJECT)).toBe(true);
  });
});
