// @vitest-environment happy-dom
import {
  CLAUDE_PROBLEM_TEXT,
  claudeApiKeyText,
  type ConnectionStatus,
  type Conversation,
  type ConversationMessage,
  type HostEvent,
} from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  checkConnections,
  connectionSettings,
  resetConnectionChecks,
} from '../connection-checks.ts';
import { CLAUDE_PLAN_URL } from './parts/sign-in-problem.ts';
import { createConversationsView } from './conversations-view.ts';

const ID = '00000000-0000-4000-8000-0000000000a1';

const conversation: Conversation = {
  id: ID,
  title: 'Inventory',
  status: 'idle',
  ai: null,
  projectId: null,
  createdAt: '2026-12-09T09:00:00.000Z',
  updatedAt: '2026-12-09T09:00:00.000Z',
};

const message = (
  id: number,
  fields: Partial<ConversationMessage> = {},
): ConversationMessage => ({
  id,
  role: 'user',
  text: 'What did I decide?',
  reads: [],
  changes: [],
  memory: [],
  attachments: [],
  error: null,
  ai: { provider: 'claude' },
  hidden: false,
  told: null,
  at: '2026-12-09T09:00:00.000Z',
  ...fields,
});

const failed = (error: string, fields: Partial<ConversationMessage> = {}) => [
  message(1),
  message(2, { role: 'assistant', text: '', error, ...fields }),
];

const SIGNED_OUT: ConnectionStatus = {
  id: 'claude',
  found: '/bin/claude',
  version: '2.1.345',
  signedIn: false,
  account: null,
  problem: 'Claude Code is not signed in.',
  fixes: [{ kind: 'signIn', command: 'claude auth login' }],
};
const READY: ConnectionStatus = {
  ...SIGNED_OUT,
  signedIn: true,
  problem: null,
  fixes: [],
};

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => resetConnectionChecks());

async function opened(
  messages: ConversationMessage[],
  first: ConnectionStatus = SIGNED_OUT,
) {
  let statuses = [first];
  const listeners = new Set<(event: HostEvent) => void>();
  const call = vi.fn(async (method: string) => {
    await Promise.resolve();
    if (method === 'conversations.list') return [conversation];
    if (method === 'conversations.get')
      return { conversation, messages: messages };
    if (method === 'connections.status') return statuses;
    return conversation;
  });
  const api = {
    call: call as never,
    onHostEvent: (listener: (event: HostEvent) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const open = vi.fn();
  const openConnection = vi.fn();
  const root = document.createElement('section');
  document.body.replaceChildren(root);
  const view = createConversationsView({
    root,
    api,
    open,
    openArtifacts: () => {},
    openConnection,
    onError: (error) => {
      throw error;
    },
  });
  view.setConnected(true);
  await checkConnections(api);
  await view.show(ID);
  await flush();
  const signIn = async (next: ConnectionStatus) => {
    statuses = [next];
    await checkConnections(api);
  };
  const named = (name: string) =>
    [...root.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => b.textContent === name,
    );
  const errors = () =>
    [...root.querySelectorAll('.chat-error')].map((e) => e.textContent);
  const note = () => root.querySelector<HTMLElement>('.chat-connection-note')!;
  return { root, call, open, openConnection, signIn, named, errors, note };
}

describe('a sign-in problem under an answer', () => {
  it('says it once, with Sign in, and holds Retry until signed in', async () => {
    const t = await opened(failed(CLAUDE_PROBLEM_TEXT.signIn));
    expect(t.errors()).toEqual(['Claude Code is not signed in.Sign in']);
    // The note under the model picker doesn't say it again.
    expect(t.note().hidden).toBe(true);
    expect(t.named('Retry')).toBeUndefined();

    const signIn = t.named('Sign in')!;
    signIn.focus();
    signIn.click();
    expect(t.openConnection).toHaveBeenCalledWith('claude');
    // It lands on the Sign in button in Settings.
    expect(connectionSettings('claude')).toBe(
      'assistant#connection-claude-sign-in connection-claude',
    );

    await t.signIn(READY);
    expect(t.errors()).toEqual([
      'Claude Code is ready now. Retry to ask again.',
    ]);
    const retry = t.named('Retry')!;
    expect(retry).toBeDefined();
    // The keyboard moves from Sign in to Retry, which took its place.
    expect(document.activeElement).toBe(retry);
    expect(connectionSettings('claude')).toBe('assistant#connection-claude');
  });

  it('keeps Sign in beside Retry when the first check already says signed in', async () => {
    const t = await opened(
      failed(CLAUDE_PROBLEM_TEXT.signIn, { id: 42 }),
      READY,
    );
    expect(t.errors()[0]).toContain('says it is signed in now');
    expect(t.named('Sign in')).toBeDefined();
    expect(t.named('Retry')).toBeDefined();
  });

  it('checks again for an answer newer than the last check', async () => {
    const later = new Date(Date.now() + 60_000).toISOString();
    const t = await opened(
      failed(CLAUDE_PROBLEM_TEXT.signIn, { id: 43, at: later }),
      READY,
    );
    const checks = () =>
      t.call.mock.calls.filter(([m]) => m === 'connections.status').length;
    // The check before it can't vouch for it: Retry waits, and one more runs.
    expect(t.named('Retry')).toBeUndefined();
    expect(checks()).toBe(2);
  });

  it('reads the words earlier builds stored', async () => {
    const t = await opened(
      failed(
        'Claude Code is not signed in. Run `claude auth login` in a terminal, then reply to try again.',
      ),
    );
    expect(t.named('Sign in')).toBeDefined();
    expect(t.errors()[0]).not.toContain('claude auth login');
  });

  it('offers a change of account, or Settings for an API key', async () => {
    // Signed in, so no check can tell: the button and Retry both stay.
    const account = await opened(failed(CLAUDE_PROBLEM_TEXT.account), READY);
    account.named('Change account')!.click();
    expect(account.openConnection).toHaveBeenCalledWith('claude');
    expect(account.named('Retry')).toBeDefined();

    const key = await opened(failed(claudeApiKeyText('ANTHROPIC_API_KEY')));
    expect(key.errors()[0]).toContain('API key');
    key.named('Fix in Settings')!.click();
    expect(key.openConnection).toHaveBeenCalledWith('claude');
    expect(key.named('Retry')).toBeUndefined();
  });

  it('keeps Retry for a plan, which can change on claude.ai', async () => {
    const t = await opened(failed(CLAUDE_PROBLEM_TEXT.plan));
    await t.signIn(READY);
    t.named('Check your plan')!.click();
    expect(t.open).toHaveBeenCalledWith({ kind: 'web', url: CLAUDE_PLAN_URL });
    expect(t.named('Retry')).toBeDefined();
  });

  it('marks a partial answer with the reason and Retry', async () => {
    const t = await opened(
      failed('Connection lost.', { text: 'Halfway' }),
      READY,
    );
    expect(t.root.textContent).toContain('Halfway');
    expect(t.errors()).toEqual(['Stopped before the end. Connection lost.']);
    t.named('Retry')!.click();
    expect(t.call).toHaveBeenCalledWith(
      'conversations.retry',
      expect.objectContaining({ answerId: 2 }),
    );
  });

  it('shows any other error as the host words it, with Retry', async () => {
    const t = await opened(failed('Claude is overloaded right now.'));
    expect(t.errors()).toEqual(['Claude is overloaded right now.']);
    expect(t.named('Retry')).toBeDefined();
    // The picked connection's own problem still shows under the picker.
    expect(t.note().hidden).toBe(false);
  });
});
