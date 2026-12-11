// @vitest-environment happy-dom
import type {
  AddedConnection,
  ConnectionStatus,
  ConnectionTest,
  HostEvent,
  InstallPlan,
  InstallResult,
  InstallTool,
  LocalServer,
} from '@ariadne/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import type { HostConnectionState } from '../host-client.ts';
import {
  checkConnections,
  resetConnectionChecks,
} from './connection-checks.ts';
import { resetConnectionNames } from './connection-names.ts';
import type { Picker } from './picker/picker.ts';
import { createAiSettings, REMOVED_KEYS_TEXT } from './ai-settings.ts';

function setUp({
  local = { url: 'http://localhost:11434/v1', models: [], error: null },
  stored = {},
  statuses = READY,
  test = { ok: true, asked: true, text: 'Ready', ms: 1234 },
  removed = false,
  plan,
  install = () => Promise.resolve(INSTALLED),
}: {
  local?: LocalServer;
  stored?: Record<string, string>;
  statuses?: ConnectionStatus[] | Error | (() => ConnectionStatus[]);
  test?: ConnectionTest | Error;
  removed?: boolean;
  plan?: InstallPlan;
  install?: () => Promise<InstallResult>;
} = {}) {
  const hostListeners = new Set<(event: HostEvent) => void>();
  const stateListeners = new Set<(state: HostConnectionState) => void>();
  const hostState = (state: HostConnectionState) => {
    for (const listener of stateListeners) listener(state);
  };
  const hostEvent = (event: HostEvent) => {
    for (const listener of hostListeners) listener(event);
  };
  document.body.innerHTML = '<div id="ai"></div>';
  const calls: { method: string; params: unknown }[] = [];
  const opened: string[] = [];
  const copied: string[] = [];
  const store = new Map<string, string>(Object.entries(stored));
  /** Connections added through the form, as the host keeps them. */
  const added: AddedConnection[] = [];
  const settings = createAiSettings({
    root: document.querySelector<HTMLElement>('#ai')!,
    api: {
      call: (async (method: string, params?: unknown) => {
        calls.push({ method, params });
        await Promise.resolve();
        if (method === 'connections.status') {
          if (statuses instanceof Error) throw statuses;
          const now = typeof statuses === 'function' ? statuses() : statuses;
          return [...now, ...added.map(signedOut)];
        }
        if (method === 'connections.add') {
          const { harness, name } = params as AddedConnection;
          if (name === 'Taken') throw new Error('That folder is taken.');
          const id = `${harness}-0a1b2c3d` as const;
          added.push({
            id,
            harness,
            name,
            folder: `/data/connections/${id}`,
            own: true,
          });
          return { names: {}, added: [...added] };
        }
        if (method === 'connections.remove') {
          added.splice(0);
          return { names: {}, added: [] };
        }
        if (method === 'connections.test') {
          if (test instanceof Error) throw test;
          return test;
        }
        if (method === 'ai.removedKeys') return { removed };
        if (method === 'connections.installPlan' && plan) return plan;
        if (method === 'connections.install') {
          const tool = (params as { tool: InstallTool }).tool;
          void install().then((result) =>
            hostEvent({
              type: 'event',
              event: 'connections.installDone',
              data: { tool, result },
            }),
          );
          return plan;
        }
        if (method === 'ai.localServer') return local;
        if (method === 'runs.models')
          return {
            models: [
              { id: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
              { id: 'claude-next-1', label: 'Claude Next 1' },
            ],
          };
        if (method === 'connections.rename') {
          const { id, name } = params as { id: string; name: string };
          if (name === 'Offline') throw new Error('Not connected');
          return { names: name ? { [id]: name } : {}, added: [] };
        }
        if (method === 'ai.setLocalServer')
          return {
            url: (params as { url: string }).url,
            models: ['qwen3:8b'],
            error: null,
          };
        throw new Error(`unexpected ${method}`);
      }) as never,
      openExternal: (url: string) => {
        opened.push(url);
        return Promise.resolve();
      },
      copyText: (text: string) => {
        copied.push(text);
        return Promise.resolve();
      },
      onHostState: (listener) => {
        stateListeners.add(listener);
        return () => stateListeners.delete(listener);
      },
      onHostEvent: (listener) => {
        hostListeners.add(listener);
        return () => hostListeners.delete(listener);
      },
    },
    storage: {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => void store.set(k, v),
    },
  });
  const q = <T extends Element>(s: string) => document.querySelector<T>(s)!;
  const flush = () => new Promise((r) => setTimeout(r, 0));
  const pick = (provider: string) => {
    const select = q<Picker>('#ai-provider');
    select.value = provider;
    select.dispatchEvent(new Event('change'));
  };
  return {
    settings,
    calls,
    opened,
    copied,
    store,
    q,
    flush,
    pick,
    hostEvent,
    hostState,
  };
}

/** What installing Codex runs, as the host plans it. */
const CODEX_PLAN: InstallPlan = {
  tool: 'codex',
  action: 'install',
  how: 'its own installer, from OpenAI',
  command: 'curl -fsSL https://chatgpt.com/codex/install.sh | sh',
  where: '/home/me/.local/bin',
  blocked: null,
  manual: 'curl -fsSL https://chatgpt.com/codex/install.sh | sh',
};

const INSTALLED: InstallResult = {
  ok: true,
  text: 'Codex 0.180.0 is installed.',
  version: '0.180.0',
  log: 'Downloading Codex\nDone\n',
};

/** Every connection set up and signed in. */
const READY: ConnectionStatus[] = (
  ['claude', 'codex', 'gemini', 'antigravity', 'local'] as const
).map((id) => ({
  id,
  found: id === 'local' ? 'http://localhost:11434/v1' : `/usr/bin/${id}`,
  version: id === 'local' ? null : '1.2.3',
  signedIn: id === 'local' ? null : true,
  account: id === 'local' ? '2 models' : null,
  problem: null,
  fixes: [],
}));

/** `READY`, with connection `id` changed. */
const withRow = (id: string, row: Partial<ConnectionStatus>) =>
  READY.map((status) => (status.id === id ? { ...status, ...row } : status));

/** An added connection's row: signed out, with its sign-in command. */
const signedOut = (connection: AddedConnection): ConnectionStatus => ({
  id: connection.id,
  found: '/usr/bin/claude',
  version: '1.2.3',
  signedIn: false,
  account: null,
  problem: 'Claude Code is not signed in.',
  fixes: [
    {
      kind: 'command',
      command: `CLAUDE_CONFIG_DIR='${connection.folder}' claude auth login`,
      label: 'Sign in',
    },
  ],
});

/** The row of connection `id`. */
const rowOf = (id: string) =>
  document.querySelector<HTMLElement>(`[data-connection="${id}"]`)!;

afterEach(() => {
  // Each test's Settings follows the names for good; start the next afresh.
  resetConnectionNames();
  resetConnectionChecks();
});

describe('AI settings', () => {
  it('shows a check made elsewhere in the window, such as the guide', async () => {
    setUp();
    await checkConnections({
      call: (() =>
        Promise.resolve(
          withRow('codex', {
            signedIn: false,
            problem: 'Codex is not signed in.',
          }),
        )) as never,
    });
    expect(rowOf('codex').querySelector('.ai-sub-state')!.textContent).toBe(
      'Needs attention',
    );
    expect(rowOf('claude').querySelector('.ai-sub-state')!.textContent).toBe(
      'Ready',
    );
    // Links to a row land on its name.
    expect(rowOf('codex').querySelector('#connection-codex')).not.toBeNull();
  });

  it('never asks for an API key', async () => {
    const { settings } = setUp();
    await settings.refresh();
    expect(document.querySelector('input[type="password"]')).toBeNull();
    expect(document.body.textContent).not.toMatch(/API key/i);
  });

  it('lists each connection with what its check found', async () => {
    const { settings } = setUp({
      statuses: withRow('claude', {
        account: 'ada@example.com · Max plan',
      }),
    });
    expect(rowOf('claude').querySelector('.ai-sub-state')!.textContent).toBe(
      'Checking…',
    );
    await settings.refresh();
    const names = [...document.querySelectorAll('.ai-sub-name')].map(
      (n) => n.textContent,
    );
    expect(names).toEqual([
      'Claude Code',
      'Codex',
      'Gemini CLI',
      'Antigravity CLI',
      'Copilot CLI',
      'Local model server',
    ]);
    const claude = rowOf('claude');
    expect(claude.querySelector('.ai-sub-state')!.textContent).toBe('Ready');
    expect(
      [...claude.querySelectorAll('.ai-sub-facts li')].map(
        (li) => li.textContent,
      ),
    ).toEqual([
      'Version 1.2.3',
      'Signed in as ada@example.com · Max plan',
      'Installed at /usr/bin/claude',
    ]);
    expect(
      rowOf('local').querySelector('.ai-sub-facts')!.textContent,
    ).toContain('Has 2 models');
  });

  it('shows a problem with its fixes, and copies a command', async () => {
    const { settings, opened, copied, flush } = setUp({
      statuses: withRow('codex', {
        signedIn: false,
        problem: 'Codex is not signed in.',
        fixes: [{ kind: 'command', command: 'codex login', label: 'Sign in' }],
      }).map((row) =>
        row.id === 'gemini'
          ? {
              ...row,
              found: null,
              version: null,
              signedIn: null,
              problem: 'Gemini CLI is not installed on this computer.',
              fixes: [
                { kind: 'install' as const, url: 'https://geminicli.com' },
              ],
            }
          : row,
      ),
    });
    await settings.refresh();
    const codex = rowOf('codex');
    expect(codex.querySelector('.ai-sub-state')!.textContent).toBe(
      'Needs attention',
    );
    expect(
      codex.querySelector<HTMLElement>('.ai-sub-state')!.dataset['state'],
    ).toBe('failed');
    expect(codex.querySelector('.ai-sub-problem')!.textContent).toBe(
      'Codex is not signed in.',
    );
    expect(codex.querySelector('.ai-sub-fix')!.textContent).toContain(
      'Sign in: codex login',
    );
    codex.querySelector<HTMLButtonElement>('.ai-sub-fix button')!.click();
    await flush();
    expect(copied).toEqual(['codex login']);
    expect(codex.querySelector('.ai-sub-copied')!.textContent).toBe(
      'Copied. Run it in a terminal.',
    );
    const gemini = rowOf('gemini');
    expect(gemini.querySelector('.ai-sub-state')!.textContent).toBe(
      'Not installed',
    );
    gemini.querySelector<HTMLButtonElement>('.ai-sub-fixes button')!.click();
    expect(opened).toEqual(['https://geminicli.com']);
  });

  it('warns before a sign-in ends, and signs in and out from the row', async () => {
    const { settings } = setUp({
      statuses: withRow('claude', {
        warning:
          'This sign-in can end in 6 days. Sign in again to keep runs and replies working.',
        fixes: [
          { kind: 'signIn', command: 'claude auth login' },
          { kind: 'signOut', command: 'claude auth logout' },
        ],
      }),
    });
    await settings.refresh();
    const claude = rowOf('claude');
    expect(claude.querySelector('.ai-sub-state')!.textContent).toBe('Ready');
    const warning = claude.querySelector<HTMLElement>('.ai-sub-problem')!;
    expect(warning.textContent).toContain('can end in 6 days');
    expect(warning.dataset['state']).toBe('warning');
    expect(
      [...claude.querySelectorAll('.ai-sub-fixes button')].map(
        (b) => b.textContent,
      ),
    ).toEqual(['Sign in', 'Sign out']);
    expect(claude.querySelector('.ai-sign-in')).not.toBeNull();
  });

  it('tests a connection and says what it answered', async () => {
    const { settings, calls, flush } = setUp();
    await settings.refresh();
    const row = rowOf('codex');
    const test = row.querySelector<HTMLButtonElement>('.ai-sub-test button')!;
    test.click();
    expect(row.querySelector('.ai-sub-tested')!.textContent).toBe('Asking…');
    expect(test.getAttribute('aria-disabled')).toBe('true');
    // A second press while it asks sends nothing more.
    test.click();
    await flush();
    expect(calls.filter((c) => c.method === 'connections.test')).toEqual([
      { method: 'connections.test', params: { id: 'codex' } },
    ]);
    expect(row.querySelector('.ai-sub-tested')!.textContent).toBe(
      'Works: it answered “Ready” in 1.2 s.',
    );
    expect(test.getAttribute('aria-disabled')).toBe('false');
  });

  it('says why a test failed', async () => {
    const statuses = [...READY];
    const { settings, flush } = setUp({
      statuses,
      test: { ok: false, asked: true, text: 'Codex is not signed in.', ms: 50 },
    });
    await settings.refresh();
    const row = rowOf('codex');
    row.querySelector<HTMLButtonElement>('.ai-sub-test button')!.click();
    await flush();
    const tested = row.querySelector<HTMLElement>('.ai-sub-tested')!;
    expect(tested.textContent).toBe('Test failed: Codex is not signed in.');
    expect(tested.dataset['state']).toBe('failed');
    // Its state changes on the next check: the old result goes.
    statuses.splice(1, 1, {
      ...READY[1]!,
      signedIn: false,
      problem: 'Not signed in.',
    });
    await settings.refresh();
    expect(tested.textContent).toBe('');
  });

  it('says so when the host could not check', async () => {
    const { settings } = setUp({ statuses: new Error('Not connected') });
    await settings.refresh();
    expect(rowOf('claude').querySelector('.ai-sub-state')!.textContent).toBe(
      'Could not check',
    );
  });

  it('says once that the old API keys were deleted', async () => {
    const { settings, q, flush } = setUp({ removed: true });
    await settings.refresh();
    await flush();
    expect(q<HTMLElement>('.ai-notice').hidden).toBe(false);
    expect(q('.ai-notice').textContent).toBe(REMOVED_KEYS_TEXT);
  });

  it('remembers the chosen model for Mail and projects', () => {
    const { store, q } = setUp();
    expect(q<Picker>('#ai-provider').value).toBe('claude');
    const model = q<Picker>('#ai-model');
    model.value = model.choices[1]!.value;
    model.dispatchEvent(new Event('change'));
    expect(JSON.parse(store.get('ariadne:ai-choice')!)).toEqual({
      provider: 'claude',
      model: model.choices[1]!.value,
    });
  });

  it("lists the local server's models", async () => {
    const { calls, q, flush, pick } = setUp({
      stored: {
        'ariadne:ai-choice': JSON.stringify({
          provider: 'local',
          model: 'qwen3:8b',
        }),
      },
    });
    // The remembered model stays while the list loads.
    expect(q<Picker>('#ai-model').value).toBe('qwen3:8b');
    pick('local');
    await flush();
    const form = q<HTMLInputElement>('#ai-server-input').form!;
    expect(form.hidden).toBe(false);
    q<HTMLInputElement>('#ai-server-input').value = 'http://127.0.0.1:1234/v1/';
    form.requestSubmit();
    await flush();
    expect(calls.at(-1)).toEqual({
      method: 'ai.setLocalServer',
      params: { url: 'http://127.0.0.1:1234/v1' },
    });
    const models = q<Picker>('#ai-model');
    expect([...models.choices].map((o) => o.value)).toEqual(['qwen3:8b']);
  });

  it('offers the models Claude Code lists once it answers, keeping the pick', async () => {
    const { settings, q, flush } = setUp({
      stored: {
        'ariadne:ai-choice': JSON.stringify({
          provider: 'claude',
          model: 'claude-fable-5-2',
        }),
      },
    });
    const model = q<Picker>('#ai-model');
    // The current family until then, Fable included.
    expect(model.choices.map((c) => c.value)).toContain('claude-fable-5-2');
    await settings.refresh();
    await flush();
    // The saved pick stays, by its name, though Claude Code no longer lists it.
    expect(model.choices.map((c) => c.text)).toEqual([
      'Claude Opus 5.5',
      'Claude Next 1',
      'Claude Fable 5.2',
    ]);
    expect(model.value).toBe('claude-fable-5-2');
  });

  it('offers only what Claude Code lists when nothing was picked', async () => {
    const { settings, q, flush } = setUp();
    await settings.refresh();
    await flush();
    const model = q<Picker>('#ai-model');
    expect(model.choices.map((c) => c.value)).toEqual([
      'claude-opus-5-5',
      'claude-next-1',
    ]);
    expect(model.value).toBe('claude-opus-5-5');
  });

  it('forgets an old provider and starts with Claude', () => {
    const { q } = setUp({
      stored: {
        'ariadne:ai-choice': JSON.stringify({
          provider: 'openai',
          model: 'gpt-6.2-sol',
        }),
      },
    });
    expect(q<Picker>('#ai-provider').value).toBe('claude');
    expect(q<Picker>('#ai-model').value).toBe('claude-opus-5-5');
  });

  it('names a connection, as every picker shows it, and puts the default back', async () => {
    const { calls, q, flush } = setUp();
    const name = q<HTMLInputElement>('#connection-name-claude');
    expect(name.value).toBe('Claude Code');
    name.focus();
    name.value = '  Work Claude ';
    name.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    // Leaving after Enter sends it only once.
    name.blur();
    await flush();
    const renames = () =>
      calls.filter((c) => c.method === 'connections.rename');
    expect(renames().map((c) => c.params)).toEqual([
      { id: 'claude', name: 'Work Claude' },
    ]);
    expect(name.value).toBe('Work Claude');
    expect(q<Picker>('#ai-provider').textContent).toBe('Work Claude');

    // Typing the tool's own name, or nothing, is the default again.
    name.focus();
    name.value = '';
    name.blur();
    await flush();
    expect(renames().at(-1)!.params).toEqual({ id: 'claude', name: '' });
    expect(name.value).toBe('Claude Code');
    expect(q<Picker>('#ai-provider').textContent).toBe('Claude Code');

    // A failed save keeps what was typed, to try again.
    name.focus();
    name.value = 'Offline';
    name.blur();
    await flush();
    expect(name.value).toBe('Offline');
    expect(q('#connection-name-claude-error').textContent).toBe(
      'Not saved; try again',
    );
  });

  it('adds a connection with its own sign-in, and removes it on a second press', async () => {
    const { settings, calls, q, flush, copied } = setUp();
    await settings.refresh();
    q<HTMLButtonElement>('.ai-add-part > button').click();
    const name = q<HTMLInputElement>('#ai-add-name');
    expect(document.activeElement).toBe(name);
    // A name is needed.
    q<HTMLFormElement>('.ai-add').requestSubmit();
    expect(q('.ai-add [role="status"]').textContent).toBe(
      'Give it a name, such as Work.',
    );
    name.value = 'Taken';
    q<HTMLFormElement>('.ai-add').requestSubmit();
    await flush();
    expect(q('.ai-add [role="status"]').textContent).toContain('taken');
    expect(q<HTMLFormElement>('.ai-add').hidden).toBe(false);

    name.value = ' Work ';
    q<HTMLFormElement>('.ai-add').requestSubmit();
    await flush();
    await flush();
    expect(calls.filter((c) => c.method === 'connections.add').at(-1)).toEqual({
      method: 'connections.add',
      params: { harness: 'claude', name: 'Work' },
    });
    expect(q<HTMLFormElement>('.ai-add').hidden).toBe(true);
    const row = rowOf('claude-0a1b2c3d');
    expect(row.querySelector('.ai-sub-name')!.textContent).toBe('Work');
    expect(row.querySelector('.hint')!.textContent).toContain(
      '/data/connections/claude-0a1b2c3d',
    );
    // Checked at once, with the sign-in command for its own folder to copy.
    await flush();
    await flush();
    row.querySelector<HTMLButtonElement>('.ai-sub-fix button')!.click();
    await flush();
    expect(copied).toEqual([
      "CLAUDE_CONFIG_DIR='/data/connections/claude-0a1b2c3d' claude auth login",
    ]);

    const remove = row.querySelector<HTMLButtonElement>('[data-key="remove"]')!;
    remove.click();
    expect(remove.textContent).toBe('Remove? Signs out and deletes its folder');
    expect(calls.some((c) => c.method === 'connections.remove')).toBe(false);
    remove.focus();
    remove.click();
    await flush();
    expect(
      document.querySelector('[data-connection="claude-0a1b2c3d"]'),
    ).toBeNull();
    // The keyboard stays in the list rather than falling to the page.
    expect(document.activeElement?.textContent).toBe('Add connection…');
  });

  it('installs a missing tool after saying what will run, then asks to sign in', async () => {
    let installed = false;
    let finish: (result: InstallResult) => void = () => undefined;
    const missing = withRow('codex', {
      found: null,
      version: null,
      signedIn: null,
      problem: 'Codex is not installed on this computer.',
      fixes: [
        { kind: 'run', tool: 'codex', action: 'install', version: null },
        { kind: 'install', url: 'https://developers.openai.com/codex/cli' },
      ],
    });
    const signedOutCodex = withRow('codex', {
      signedIn: false,
      problem: 'Codex is not signed in.',
      fixes: [{ kind: 'command', command: 'codex login', label: 'Sign in' }],
    });
    const { settings, calls, flush, hostEvent } = setUp({
      statuses: () => (installed ? signedOutCodex : missing),
      plan: CODEX_PLAN,
      install: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    });
    await settings.refresh();
    const codex = rowOf('codex');
    const button = codex.querySelector<HTMLButtonElement>(
      '[data-key="run:install"]',
    )!;
    expect(button.textContent).toBe('Install Codex…');
    button.focus();
    button.click();
    await flush();
    const part = codex.querySelector<HTMLElement>('.ai-install')!;
    expect(part.hidden).toBe(false);
    expect(part.querySelector('.ai-install-said')!.textContent).toBe(
      'Install Codex with its own installer, from OpenAI? Ariadne will run:',
    );
    expect(part.querySelector('code')!.textContent).toBe(CODEX_PLAN.command);
    // Nothing runs before the user agrees.
    expect(calls.some((c) => c.method === 'connections.install')).toBe(false);
    part.querySelector<HTMLButtonElement>('[data-key="install-go"]')!.click();
    await flush();
    expect(calls.at(-1)).toEqual({
      method: 'connections.install',
      params: { tool: 'codex', action: 'install' },
    });
    expect(part.querySelector('.ai-install-said')!.textContent).toBe(
      'Installing Codex…',
    );
    hostEvent({
      type: 'event',
      event: 'connections.installOutput',
      data: { tool: 'gemini', text: 'Not this one\n' },
    });
    hostEvent({
      type: 'event',
      event: 'connections.installOutput',
      data: { tool: 'codex', text: 'Downloading Codex 0.180.0\n' },
    });
    expect(part.querySelector('.ai-install-latest')!.textContent).toBe(
      'Downloading Codex 0.180.0',
    );
    // A check while it installs leaves the install in place.
    await settings.refresh();
    expect(part.isConnected && !part.hidden).toBe(true);
    installed = true;
    finish(INSTALLED);
    await flush();
    await flush();
    await flush();
    expect(part.querySelector('.ai-install-said')!.textContent).toBe(
      'Codex 0.180.0 is installed. Sign in to it next.',
    );
    expect(codex.querySelector('.ai-sub-problem')!.textContent).toBe(
      'Codex is not signed in.',
    );
    expect(document.activeElement?.getAttribute('aria-label')).toBe(
      'Copy codex login',
    );
  });

  it('shows the steps for a terminal when an install needs admin rights', async () => {
    const { settings, calls, flush, copied } = setUp({
      statuses: withRow('gemini', {
        fixes: [
          { kind: 'run', tool: 'gemini', action: 'update', version: '0.80.0' },
        ],
      }),
      plan: {
        tool: 'gemini',
        action: 'update',
        how: 'its npm package, from Google',
        command: null,
        where: '/usr/bin',
        blocked: 'npm puts programs in /usr, which needs admin rights.',
        manual: 'npm install -g @google/gemini-cli@latest',
      },
    });
    await settings.refresh();
    const gemini = rowOf('gemini');
    const button = gemini.querySelector<HTMLButtonElement>(
      '[data-key="run:update"]',
    )!;
    expect(button.textContent).toBe('Update to 0.80.0…');
    button.click();
    await flush();
    const part = gemini.querySelector<HTMLElement>('.ai-install')!;
    expect(part.querySelector('.ai-install-said')!.textContent).toBe(
      'npm puts programs in /usr, which needs admin rights.',
    );
    expect(part.querySelector('[data-key="install-go"]')).toBeNull();
    part.querySelector<HTMLButtonElement>('.ai-sub-fix button')!.click();
    await flush();
    expect(copied).toEqual(['npm install -g @google/gemini-cli@latest']);
    expect(calls.some((c) => c.method === 'connections.install')).toBe(false);
  });

  it('shows what the installer printed when it fails', async () => {
    const { settings, flush } = setUp({
      statuses: withRow('codex', {
        fixes: [
          { kind: 'run', tool: 'codex', action: 'update', version: '9.0.0' },
        ],
      }),
      plan: { ...CODEX_PLAN, action: 'update' },
      install: () =>
        Promise.resolve({
          ok: false,
          text: 'The update stopped with an error (exit code 1). What it printed is below.',
          version: null,
          log: 'curl: (6) Could not resolve host\n',
        }),
    });
    await settings.refresh();
    const codex = rowOf('codex');
    codex.querySelector<HTMLButtonElement>('[data-key="run:update"]')!.click();
    await flush();
    codex.querySelector<HTMLButtonElement>('[data-key="install-go"]')!.click();
    await flush();
    await flush();
    const part = codex.querySelector<HTMLElement>('.ai-install')!;
    expect(part.querySelector('.ai-install-said')!.textContent).toBe(
      'The update stopped with an error (exit code 1). What it printed is below.',
    );
    const details = part.querySelector<HTMLDetailsElement>('details')!;
    expect(details.hidden).toBe(false);
    expect(details.open).toBe(true);
    expect(details.querySelector('pre')!.textContent).toBe(
      'curl: (6) Could not resolve host\n',
    );
  });

  it('stops waiting when the host goes away mid-install', async () => {
    const { settings, flush, hostState } = setUp({
      statuses: withRow('codex', {
        fixes: [
          { kind: 'run', tool: 'codex', action: 'update', version: '9.0.0' },
        ],
      }),
      plan: { ...CODEX_PLAN, action: 'update' },
      install: () => new Promise(() => undefined),
    });
    await settings.refresh();
    const codex = rowOf('codex');
    codex.querySelector<HTMLButtonElement>('[data-key="run:update"]')!.click();
    await flush();
    codex.querySelector<HTMLButtonElement>('[data-key="install-go"]')!.click();
    await flush();
    hostState({ status: 'connecting' });
    expect(codex.querySelector('.ai-install-said')!.textContent).toMatch(
      /^Ariadne lost touch with its background service/,
    );
    // The row's button works again.
    codex
      .querySelector<HTMLButtonElement>('[data-key="install-close"]')!
      .click();
    codex.querySelector<HTMLButtonElement>('[data-key="run:update"]')!.click();
    await flush();
    expect(codex.querySelector<HTMLElement>('.ai-install')!.hidden).toBe(false);
  });
});
