import {
  RUN_HARNESSES,
  type ClaudeSignIn,
  type RunHarness,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../ipc.ts';
import { el } from './dom.ts';

/**
 * Settings' list of the AI subscriptions Ariadne uses: each company's own
 * tool on this computer, signed in to the user's plan. Ariadne never takes
 * an API key. Claude Code says whether it is signed in; the others are
 * checked when a run starts (a live check for each is #587).
 */

/** Claude Code's sign-in, in words, and whether it is fine as it is. */
const CLAUDE_STATE: Record<ClaudeSignIn, { text: string; ok: boolean }> = {
  signedIn: { text: 'Signed in', ok: true },
  signedOut: { text: 'Not signed in', ok: false },
  apiKey: {
    text: 'Set up with an API key, which Ariadne refuses',
    ok: false,
  },
  notInstalled: { text: 'Not installed', ok: false },
  unknown: { text: 'Could not tell; update Claude Code', ok: false },
};

/** What each tool is used for here. */
const USED_FOR: Record<RunHarness, string> = {
  claude: 'The assistant, Mail and agent runs.',
  codex: 'Agent runs.',
  gemini: 'Agent runs.',
  antigravity: 'Agent runs.',
};

export interface AiSubscriptions {
  readonly element: HTMLElement;
  /** Asks again whether Claude Code is signed in. */
  refresh(): Promise<void>;
}

export function createAiSubscriptions(
  api: Pick<AriadneBridge, 'call'>,
): AiSubscriptions {
  const claudeState = el('span', {
    className: 'save-status ai-sub-state',
    textContent: 'Checking…',
  });
  claudeState.dataset['state'] = 'pending';
  const check = el('button', {
    type: 'button',
    className: 'quiet small',
    textContent: 'Check again',
  });
  const rows = (Object.keys(RUN_HARNESSES) as RunHarness[]).map((id) =>
    row(id, id === 'claude' ? [claudeState, check] : []),
  );
  const element = el(
    'div',
    { className: 'ai-subs' },
    el('h3', { className: 'ai-subs-title', textContent: 'Subscriptions' }),
    el('ul', { className: 'ai-subs-list' }, ...rows),
  );

  /** Counts checks, so only the newest answer is shown. */
  let asked = 0;
  async function refresh(): Promise<void> {
    const mine = ++asked;
    check.setAttribute('aria-disabled', 'true');
    let state: ClaudeSignIn;
    try {
      state = (await api.call('runs.claudeSignIn')).state;
    } catch {
      state = 'unknown';
    }
    if (mine !== asked) return;
    check.setAttribute('aria-disabled', 'false');
    const { text, ok } = CLAUDE_STATE[state];
    claudeState.textContent = text;
    claudeState.dataset['state'] = ok ? 'saved' : 'failed';
  }
  check.addEventListener('click', () => {
    if (check.getAttribute('aria-disabled') !== 'true') void refresh();
  });
  return { element, refresh };
}

function row(id: RunHarness, status: HTMLElement[]): HTMLLIElement {
  const info = RUN_HARNESSES[id];
  return el(
    'li',
    { className: 'ai-sub' },
    el(
      'div',
      { className: 'ai-sub-head' },
      el('span', { className: 'ai-sub-name', textContent: info.name }),
      el('span', {
        className: 'ai-sub-account',
        textContent: `Your ${info.account}`,
      }),
      ...status,
    ),
    el(
      'p',
      { className: 'hint' },
      `${USED_FOR[id]} Sign in once with `,
      el('code', { textContent: info.signIn }),
      ' in a terminal.',
    ),
  );
}
