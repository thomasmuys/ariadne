import {
  CONNECTION_DEFAULT_NAMES,
  DefaultConnectionId,
  RUN_HARNESSES,
  type AddedConnection,
  type ConnectionFix,
  type ConnectionId,
  type ConnectionStatus,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../ipc.ts';
import { createAddConnection } from './ai-connection-add.ts';
import {
  createToolInstall,
  runFixLabel,
  type ToolInstallApi,
  type ToolInstallPart,
} from './ai-tool-install.ts';
import { connectionNameField } from './ai-connection-name.ts';
import {
  createSignIn,
  signInButton,
  type SignInApi,
  type SignInPart,
} from './ai-sign-in.ts';
import { armOnce } from './armed-button.ts';
import {
  addedConnections,
  nameOf,
  onConnectionNames,
  removeConnection,
} from './connection-names.ts';
import {
  checkConnections,
  connectionAnchor,
  onConnectionChecks,
  statusOf,
} from './connection-checks.ts';
import {
  statusWords,
  testWords,
  type ConnectionState,
} from './connection-state.ts';
import { el } from './dom.ts';
import { errorText } from './error-text.ts';
import { drawnState } from './hold-redraws.ts';
import { latestAnswer } from './latest-answer.ts';

/**
 * Settings' list of connections: the AI subscriptions Ariadne uses (each
 * company's own tool on this computer, signed in to the user's plan) and
 * the local model server. Each row says whether the tool is installed, its
 * version, whether it is signed in and as whom, what is wrong and how to
 * fix it, and has a Test that asks it one word the way the assistant
 * would. Each also has the name model pickers show it by. Ariadne never
 * takes an API key.
 */

/** What the section uses of the window's bridge. */
export type SubscriptionsApi = Pick<AriadneBridge, 'openExternal'> &
  ToolInstallApi &
  SignInApi;

/** The account each connection uses, after "Your". */
const ACCOUNTS: Record<DefaultConnectionId, string> = {
  claude: RUN_HARNESSES.claude.account,
  codex: RUN_HARNESSES.codex.account,
  gemini: RUN_HARNESSES.gemini.account,
  antigravity: RUN_HARNESSES.antigravity.account,
  copilot: RUN_HARNESSES.copilot.account,
  local: 'Ollama, LM Studio or similar',
};

/** What each connection is used for here. */
const USED_FOR: Record<DefaultConnectionId, string> = {
  claude: 'The assistant, Mail and agent runs.',
  codex: 'The assistant and agent runs.',
  gemini: 'The assistant and agent runs.',
  antigravity:
    'Agent runs. It keeps one Google sign-in per computer, so it has one connection.',
  copilot:
    'The assistant and agent runs. It keeps one GitHub sign-in per computer, so it has one connection.',
  local:
    'The assistant and Mail. Pick it under Default model to set its address.',
};

export interface AiSubscriptions {
  readonly element: HTMLElement;
  /** Checks every connection again. */
  refresh(): Promise<void>;
}

export function createAiSubscriptions(api: SubscriptionsApi): AiSubscriptions {
  const check = el('button', {
    type: 'button',
    className: 'quiet small',
    textContent: 'Check again',
  });
  const defaults = DefaultConnectionId.options.map((id) =>
    createRow(api, { id, refresh: () => refresh() }),
  );
  /** Rows of added connections, by id, in the order they were added. */
  const added = new Map<ConnectionId, Row>();
  const list = el('ul', { className: 'ai-subs-list' });
  const rows = () => [...defaults, ...added.values()];
  const add = createAddConnection(api);
  /** Whether Settings has asked for a check yet; none runs before. */
  let checked = false;
  const element = el(
    'div',
    { className: 'ai-subs' },
    el(
      'div',
      { className: 'ai-subs-head' },
      el('h3', {
        className: 'ai-subs-title',
        id: 'ai-connections',
        textContent: 'Connections',
      }),
      check,
    ),
    el('p', {
      className: 'hint',
      textContent:
        "Checking reads each tool's own setup and uses none of your plan. Test asks it for one word, which uses a little.",
    }),
    list,
    add,
  );

  /** Shows what the window's last check found, from here or elsewhere. */
  function showChecked(): void {
    for (const row of rows()) {
      const status = statusOf(row.id);
      if (status) row.show(status);
    }
  }
  onConnectionChecks(showChecked);

  /** Shows a row for each added connection: new ones in, removed ones out. */
  function showAdded(): void {
    const now = addedConnections();
    for (const [id, row] of added)
      if (!now.some((connection) => connection.id === id)) {
        row.dispose();
        row.element.remove();
        added.delete(id);
      }
    const fresh = now.filter((connection) => !added.has(connection.id));
    for (const connection of fresh)
      added.set(
        connection.id,
        createRow(api, { id: connection.id, added: connection, refresh }),
      );
    // Put in place without taking out rows that stay, so focus stays put.
    for (const row of rows())
      if (row.element.parentElement !== list) list.append(row.element);
    // A connection added here or in another window gets checked at once.
    if (fresh.length > 0 && checked) void refresh();
  }
  showAdded();
  // Settings lives as long as the window, so this follows for good.
  onConnectionNames(showAdded);

  /** Only the newest check's answer is shown. */
  const checks = latestAnswer();
  async function refresh(): Promise<void> {
    checked = true;
    const asked = checks.ask();
    check.setAttribute('aria-disabled', 'true');
    let failed: string | undefined;
    try {
      const answer = await checkConnections(api);
      // A check that started before a connection was added doesn't know
      // it; one more check does.
      if (rows().some((row) => !answer.some((status) => status.id === row.id)))
        await checkConnections(api);
    } catch (error) {
      failed = errorText(error);
    }
    if (asked.stale()) return;
    check.setAttribute('aria-disabled', 'false');
    if (failed === undefined) showChecked();
    else for (const row of rows()) row.show(failed);
  }
  check.addEventListener('click', () => {
    if (check.getAttribute('aria-disabled') === 'true') return;
    for (const row of rows()) row.show(undefined);
    void refresh();
  });
  return { element, refresh };
}

interface Row {
  id: ConnectionId;
  element: HTMLLIElement;
  /** Shows a status, a check on its way (undefined), or why none came. */
  show(status: ConnectionStatus | undefined | string): void;
  dispose(): void;
}

interface RowOptions {
  id: ConnectionId;
  added?: AddedConnection;
  /** Checks every connection again, as after an install. */
  refresh: () => Promise<void>;
}

function createRow(
  api: SubscriptionsApi,
  { id, added, refresh }: RowOptions,
): Row {
  const state = el('span', { className: 'save-status ai-sub-state' });
  const facts = el('ul', { className: 'ai-sub-facts' });
  const problem = el('p', { className: 'ai-sub-problem', hidden: true });
  const fixes = el('div', { className: 'ai-sub-fixes' });
  const test = el('button', {
    type: 'button',
    className: 'small',
    textContent: 'Test',
  });
  test.dataset['key'] = 'test';
  const tested = el('span', {
    className: 'ai-sub-tested',
    id: `connection-${id}-tested`,
  });
  tested.setAttribute('role', 'status');
  test.setAttribute('aria-describedby', tested.id);
  const testing = el('div', { className: 'ai-sub-test' }, test, tested);
  const { head, title } = rowHead(id, added, state);
  const naming = connectionNameField(api, id);
  const install = rowInstall(api, {
    refresh,
    fixes,
    title,
    row: () => element,
  });
  const signIn = createSignIn(api, id, { onDone: () => void refresh() });
  const element = el(
    'li',
    { className: 'ai-sub' },
    ...head,
    facts,
    problem,
    fixes,
    install.element,
    signIn.element,
    testing,
    naming.element,
    ...(added ? [removePart(api, added)] : []),
  );
  // An added connection is called by its name, which the user can change.
  const stopNaming = added
    ? onConnectionNames(() => (title.textContent = nameOf(id)))
    : () => true;
  element.dataset['connection'] = id;
  const drawn = drawnState();
  /** Only the newest test's answer is shown. */
  const tests = latestAnswer();
  /** The last state a check answered with. */
  let settled: ConnectionState | undefined;

  function clearTest(): void {
    tests.drop();
    tested.textContent = '';
    delete tested.dataset['state'];
    test.setAttribute('aria-disabled', 'false');
  }

  function show(status: ConnectionStatus | undefined | string): void {
    if (!drawn.changed(status ?? null)) return;
    const words =
      typeof status === 'string'
        ? { state: 'attention' as const, word: 'Could not check', facts: [] }
        : statusWords(status);
    // A test result stays only while the state it was taken in holds.
    if (words.state !== 'checking') {
      if (settled !== undefined && settled !== words.state) clearTest();
      settled = words.state;
    }
    state.textContent = words.word;
    state.dataset['state'] = DOT[words.state];
    facts.replaceChildren(
      ...words.facts.map((fact) => el('li', { textContent: fact })),
    );
    const said = problemOf(status, words.state);
    problem.textContent = said.text;
    problem.hidden = !said.text;
    // Not installed or not running is no fault, and there is nothing to test.
    problem.dataset['state'] = said.state;
    testing.hidden =
      words.state === 'off' && !testing.contains(document.activeElement);
    drawFixes(fixes, typeof status === 'object' ? status.fixes : [], {
      draw: (fix) => drawFix(api, fix, { id, install, signIn, refresh }),
      fallback: test,
    });
  }

  test.addEventListener('click', () => {
    if (test.getAttribute('aria-disabled') === 'true') return;
    const asked = tests.ask();
    test.setAttribute('aria-disabled', 'true');
    tested.textContent = 'Asking…';
    delete tested.dataset['state'];
    api
      .call('connections.test', { id })
      .then(
        (answer) => {
          if (asked.stale()) return;
          tested.textContent = testWords(answer);
          tested.dataset['state'] = answer.ok ? 'ok' : 'failed';
        },
        (error: unknown) => {
          if (asked.stale()) return;
          tested.textContent = `Test failed: ${errorText(error)}`;
          tested.dataset['state'] = 'failed';
        },
      )
      .finally(() => {
        if (!asked.stale()) test.setAttribute('aria-disabled', 'false');
      });
  });

  show(undefined);
  return {
    id,
    element,
    show,
    dispose: () => {
      stopNaming();
      naming.stop();
      install.dispose();
      signIn.dispose();
    },
  };
}

/**
 * A row's install part. Once installed, the next step is signing in, so
 * the keyboard moves to its fix after the row is checked again.
 */
function rowInstall(
  api: SubscriptionsApi,
  parts: {
    refresh: () => Promise<void>;
    fixes: HTMLElement;
    title: HTMLElement;
    row: () => HTMLElement;
  },
): ToolInstallPart {
  const { refresh, fixes, title, row } = parts;
  return createToolInstall(api, {
    onDone: (result) => {
      void refresh().then(() => {
        if (!result.ok || !row().isConnected) return;
        const signIn = fixes.querySelector<HTMLElement>('[data-sign-in]');
        if (signIn && row().contains(document.activeElement)) signIn.focus();
      });
    },
    onClose: () =>
      (fixes.querySelector<HTMLElement>('[data-key^="run:"]') ?? title).focus(),
  });
}

/** A row's name, account, state and what it is for. */
function rowHead(
  id: ConnectionId,
  added: AddedConnection | undefined,
  state: HTMLElement,
): { head: HTMLElement[]; title: HTMLElement } {
  const tool = added?.harness ?? (id as DefaultConnectionId);
  // Where links to this row land (`assistant#connection-claude`).
  const title = el('span', {
    className: 'ai-sub-name',
    id: connectionAnchor(id),
    tabIndex: -1,
    textContent: added ? nameOf(id) : CONNECTION_DEFAULT_NAMES[tool],
  });
  const account = el('span', {
    className: 'ai-sub-account',
    textContent: added
      ? `${CONNECTION_DEFAULT_NAMES[tool]} · another ${ACCOUNTS[tool]}`
      : `Your ${ACCOUNTS[tool]}`,
  });
  const usedFor = el('p', {
    className: added ? 'hint ai-sub-folder' : 'hint',
    textContent: added ? addedHint(added) : USED_FOR[tool],
  });
  return {
    head: [
      el('div', { className: 'ai-sub-head' }, title, account, state),
      usedFor,
    ],
    title,
  };
}

/** What an added connection's row says about where its sign-in lives. */
function addedHint({ harness, folder, own }: AddedConnection): string {
  return own
    ? `${USED_FOR[harness]} Its sign-in is kept apart, in a folder Ariadne made: ${folder}`
    : `${USED_FOR[harness]} Its sign-in is kept in ${folder}.`;
}

/**
 * Remove, on a second press. A folder Ariadne made goes with it (signed out
 * first); a folder the user pointed at stays.
 */
function removePart(
  api: SubscriptionsApi,
  connection: AddedConnection,
): HTMLElement {
  const said = el('span', { className: 'ai-sub-copied' });
  said.setAttribute('role', 'status');
  const button = el('button', {
    type: 'button',
    className: 'quiet small',
    textContent: 'Remove connection',
  });
  button.dataset['key'] = 'remove';
  armOnce(button, {
    armedText: connection.own
      ? 'Remove? Signs out and deletes its folder'
      : 'Remove? Its folder stays',
    onConfirm: () => {
      said.textContent = 'Removing…';
      removeConnection(api, connection.id).then(
        () => {
          said.textContent = '';
          // The row went with its button: keep the keyboard in the list.
          if (!button.isConnected && document.activeElement === document.body)
            document
              .querySelector<HTMLElement>('[data-key="add-connection"]')
              ?.focus();
        },
        (error: unknown) => (said.textContent = errorText(error)),
      );
    },
  });
  return el('div', { className: 'ai-sub-fixes' }, button, said);
}

/**
 * Draws a row's fixes. A redraw under the keyboard puts it back on the
 * same fix, or on `fallback` when that fix is gone.
 */
function drawFixes(
  fixes: HTMLElement,
  list: readonly ConnectionFix[],
  {
    draw,
    fallback,
  }: { draw: (fix: ConnectionFix) => HTMLElement; fallback: HTMLElement },
): void {
  const focused = fixes.contains(document.activeElement)
    ? (document.activeElement as HTMLElement).dataset['key']
    : undefined;
  fixes.replaceChildren(...list.map(draw));
  if (focused !== undefined)
    (
      fixes.querySelector<HTMLElement>(`[data-key="${CSS.escape(focused)}"]`) ??
      fallback
    ).focus();
}

/** The status dot for each state, as `.save-status` draws them. */
const DOT: Record<ConnectionState, string> = {
  checking: 'pending',
  ready: 'saved',
  attention: 'failed',
  off: 'off',
};

/**
 * What a row says below its facts: the problem, or a warning while it
 * still works (`warning` state), or why the check failed.
 */
function problemOf(
  status: ConnectionStatus | undefined | string,
  state: ConnectionState,
): { text: string; state: string } {
  if (typeof status === 'string') return { text: status, state };
  const warning = status?.warning;
  if (status?.problem) return { text: status.problem, state };
  if (warning) return { text: warning, state: 'warning' };
  return { text: '', state };
}

/** A row's button or part for one fix. */
function drawFix(
  api: SubscriptionsApi,
  fix: ConnectionFix,
  parts: {
    id: ConnectionId;
    install: ToolInstallPart;
    signIn: SignInPart;
    refresh: () => Promise<void>;
  },
): HTMLElement {
  if (fix.kind !== 'signIn' && fix.kind !== 'signOut')
    return fixPart(api, fix, parts.install);
  return signInButton(api, fix, {
    id: parts.id,
    part: parts.signIn,
    onSignedOut: () => void parts.refresh(),
  });
}

/**
 * One way to fix a problem: install or update the tool, open its install
 * page, or copy a command.
 */
function fixPart(
  api: SubscriptionsApi,
  fix: Exclude<ConnectionFix, { kind: 'signIn' | 'signOut' }>,
  install: ToolInstallPart,
): HTMLElement {
  if (fix.kind === 'run') {
    const button = el('button', {
      type: 'button',
      className: fix.action === 'install' ? 'primary small' : 'small',
      textContent: runFixLabel(fix),
    });
    button.dataset['key'] = `run:${fix.action}`;
    button.addEventListener('click', () => {
      if (!install.busy()) install.open(fix);
    });
    return button;
  }
  if (fix.kind === 'install') {
    const button = el('button', {
      type: 'button',
      className: 'small',
      textContent: 'Install page…',
      title: fix.url,
    });
    button.dataset['key'] = `install:${fix.url}`;
    button.addEventListener('click', () => void api.openExternal(fix.url));
    return button;
  }
  const said = el('span', { className: 'ai-sub-copied' });
  said.setAttribute('role', 'status');
  const button = el('button', {
    type: 'button',
    className: 'quiet small',
    textContent: 'Copy',
  });
  button.dataset['key'] = `command:${fix.command}`;
  if (fix.label === 'Sign in') button.dataset['signIn'] = '';
  button.setAttribute('aria-label', `Copy ${fix.command}`);
  button.addEventListener('click', () => {
    api.copyText(fix.command).then(
      () => (said.textContent = 'Copied. Run it in a terminal.'),
      () => (said.textContent = 'Select the command to copy it.'),
    );
  });
  return el(
    'span',
    { className: 'ai-sub-fix' },
    `${fix.label}: `,
    el('code', { textContent: fix.command }),
    button,
    said,
  );
}
