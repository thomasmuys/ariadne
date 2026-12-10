import {
  CONNECTION_DEFAULT_NAMES,
  ConnectionId,
  RUN_HARNESSES,
  type ConnectionFix,
  type ConnectionStatus,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../ipc.ts';
import { connectionNameField } from './ai-connection-name.ts';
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
export type SubscriptionsApi = Pick<
  AriadneBridge,
  'call' | 'openExternal' | 'copyText'
>;

/** The account each connection uses, after "Your". */
const ACCOUNTS: Record<ConnectionId, string> = {
  claude: RUN_HARNESSES.claude.account,
  codex: RUN_HARNESSES.codex.account,
  gemini: RUN_HARNESSES.gemini.account,
  antigravity: RUN_HARNESSES.antigravity.account,
  local: 'Ollama, LM Studio or similar',
};

/** What each connection is used for here. */
const USED_FOR: Record<ConnectionId, string> = {
  claude: 'The assistant, Mail and agent runs.',
  codex: 'The assistant and agent runs.',
  gemini: 'The assistant and agent runs.',
  antigravity: 'Agent runs.',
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
  const rows = ConnectionId.options.map((id) => createRow(api, id));
  const element = el(
    'div',
    { className: 'ai-subs' },
    el(
      'div',
      { className: 'ai-subs-head' },
      el('h3', { className: 'ai-subs-title', textContent: 'Connections' }),
      check,
    ),
    el('p', {
      className: 'hint',
      textContent:
        "Checking reads each tool's own setup and uses none of your plan. Test asks it for one word, which uses a little.",
    }),
    el('ul', { className: 'ai-subs-list' }, ...rows.map((row) => row.element)),
  );

  /** Shows what the window's last check found, from here or elsewhere. */
  function showChecked(): void {
    for (const row of rows) {
      const status = statusOf(row.id);
      if (status) row.show(status);
    }
  }
  onConnectionChecks(showChecked);

  /** Counts checks, so only the newest answer is shown. */
  let asked = 0;
  async function refresh(): Promise<void> {
    const mine = ++asked;
    check.setAttribute('aria-disabled', 'true');
    let failed: string | undefined;
    try {
      await checkConnections(api);
    } catch (error) {
      failed = errorText(error);
    }
    if (mine !== asked) return;
    check.setAttribute('aria-disabled', 'false');
    if (failed === undefined) showChecked();
    else for (const row of rows) row.show(failed);
  }
  check.addEventListener('click', () => {
    if (check.getAttribute('aria-disabled') === 'true') return;
    for (const row of rows) row.show(undefined);
    void refresh();
  });
  return { element, refresh };
}

interface Row {
  id: ConnectionId;
  element: HTMLLIElement;
  /** Shows a status, a check on its way (undefined), or why none came. */
  show(status: ConnectionStatus | undefined | string): void;
}

function createRow(api: SubscriptionsApi, id: ConnectionId): Row {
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
  const element = el(
    'li',
    { className: 'ai-sub' },
    el(
      'div',
      { className: 'ai-sub-head' },
      // Where links to this row land (`assistant#connection-claude`).
      el('span', {
        className: 'ai-sub-name',
        id: connectionAnchor(id),
        tabIndex: -1,
        textContent: CONNECTION_DEFAULT_NAMES[id],
      }),
      el('span', {
        className: 'ai-sub-account',
        textContent: `Your ${ACCOUNTS[id]}`,
      }),
      state,
    ),
    el('p', { className: 'hint', textContent: USED_FOR[id] }),
    facts,
    problem,
    fixes,
    testing,
    connectionNameField(api, id),
  );
  element.dataset['connection'] = id;
  const drawn = drawnState();
  /** Counts tests, so only the newest answer is shown. */
  let tests = 0;
  /** The last state a check answered with. */
  let settled: ConnectionState | undefined;

  function clearTest(): void {
    tests += 1;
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
    const text = typeof status === 'string' ? status : status?.problem;
    problem.textContent = text ?? '';
    problem.hidden = !text;
    // Not installed or not running is no fault, and there is nothing to test.
    problem.dataset['state'] = words.state;
    testing.hidden =
      words.state === 'off' && !testing.contains(document.activeElement);
    const focused = fixes.contains(document.activeElement)
      ? (document.activeElement as HTMLElement).dataset['key']
      : undefined;
    fixes.replaceChildren(
      ...(typeof status === 'object' ? status.fixes : []).map((fix) =>
        fixPart(api, fix),
      ),
    );
    // A redraw under the keyboard puts it back on the same fix, or on Test.
    if (focused !== undefined)
      (
        fixes.querySelector<HTMLElement>(
          `[data-key="${CSS.escape(focused)}"]`,
        ) ?? test
      ).focus();
  }

  test.addEventListener('click', () => {
    if (test.getAttribute('aria-disabled') === 'true') return;
    const mine = ++tests;
    test.setAttribute('aria-disabled', 'true');
    tested.textContent = 'Asking…';
    delete tested.dataset['state'];
    api
      .call('connections.test', { id })
      .then(
        (answer) => {
          if (mine !== tests) return;
          tested.textContent = testWords(answer);
          tested.dataset['state'] = answer.ok ? 'ok' : 'failed';
        },
        (error: unknown) => {
          if (mine !== tests) return;
          tested.textContent = `Test failed: ${errorText(error)}`;
          tested.dataset['state'] = 'failed';
        },
      )
      .finally(() => {
        if (mine === tests) test.setAttribute('aria-disabled', 'false');
      });
  });

  show(undefined);
  return { id, element, show };
}

/** The status dot for each state, as `.save-status` draws them. */
const DOT: Record<ConnectionState, string> = {
  checking: 'pending',
  ready: 'saved',
  attention: 'failed',
  off: 'off',
};

/** One way to fix a problem: open the install page, or copy a command. */
function fixPart(api: SubscriptionsApi, fix: ConnectionFix): HTMLElement {
  if (fix.kind === 'install') {
    const button = el('button', {
      type: 'button',
      className: 'small',
      textContent: 'Install…',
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
