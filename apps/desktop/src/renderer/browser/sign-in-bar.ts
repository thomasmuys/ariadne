import type {
  BrowserAction,
  BrowserTab,
} from '../../browser-tabs/browser-state.ts';
import { siteName } from '../../browser-tabs/site-permissions.ts';
import {
  MAX_CREDENTIAL_LENGTH,
  type SignInPrompt,
} from '../../browser-tabs/site-sign-in.ts';
import { button, el } from '../dom.ts';

export interface SignInBar {
  /** Shows the active tab's sign-in request, if it has one; `tabs` are all the window's. */
  render(tab: BrowserTab | undefined, tabs: readonly BrowserTab[]): void;
}

/** What was typed for a request not on show, kept until it is answered or gone. */
interface Draft {
  user: string;
  password: string;
}

/**
 * The bar under the address bar where a site asks for a user name and
 * password (HTTP sign-in): Sign in, or Cancel to see the page without.
 * It redraws only for another request, so a push from main never replaces
 * what is being typed, and it keeps what was typed while another tab shows.
 */
export function createSignInBar(options: {
  /** The empty, hidden form the bar is drawn in. */
  root: HTMLFormElement;
  act(action: BrowserAction): void;
  /** Where the keyboard goes once the bar hides under it. */
  afterAnswer(): void;
  /** Whether a new request may take the keyboard: nothing else is being typed in. */
  mayFocus(prompt: SignInPrompt): boolean;
}): SignInBar {
  const { root, act } = options;
  root.setAttribute('aria-label', 'Sign in to site');
  const text = el('p', { className: 'browser-sign-in-text' });
  // Said once when a request shows.
  text.setAttribute('role', 'status');
  const note = el('p', { className: 'browser-sign-in-note' });
  const user = field('text', 'User name');
  const password = field('password', 'Password');
  const submit = el('button', {
    type: 'submit',
    className: 'small primary',
    textContent: 'Sign in',
  });
  const cancel = button('Cancel', () => answer(false), { className: 'small' });
  root.append(text, note, user.label, password.label, submit, cancel);
  root.hidden = true;

  /** The request on show, with the tab it is on. */
  let shown: { tab: string; profile: string; prompt: SignInPrompt } | undefined;
  const drafts = new Map<string, Draft>();
  /** The user name last tried for each site, per profile, to fill in when it asks again. */
  const lastUser = new Map<string, string>();

  root.addEventListener('submit', (event) => {
    event.preventDefault();
    answer(true);
  });
  root.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    answer(false);
  });

  function answer(signIn: boolean): void {
    if (!shown) return;
    const hadFocus = root.contains(document.activeElement);
    const { tab, profile, prompt } = shown;
    act({
      type: 'sign-in',
      id: tab,
      prompt: prompt.id,
      ...(signIn
        ? {
            credentials: {
              user: user.input.value,
              password: password.input.value,
            },
          }
        : {}),
    });
    drafts.delete(prompt.id);
    if (signIn) lastUser.set(`${profile} ${prompt.origin}`, user.input.value);
    clear();
    if (hadFocus) options.afterAnswer();
  }

  function clear(): void {
    shown = undefined;
    root.hidden = true;
    user.input.value = '';
    password.input.value = '';
  }

  /** Keeps what was typed for the request on show, before another replaces it. */
  function keepDraft(): void {
    if (!shown) return;
    const typed = { user: user.input.value, password: password.input.value };
    if (typed.user || typed.password) drafts.set(shown.prompt.id, typed);
  }

  function show(tab: BrowserTab, prompt: SignInPrompt): void {
    const hadFocus = root.contains(document.activeElement);
    shown = { tab: tab.id, profile: tab.profile, prompt };
    // Shown before the words change, so screen readers hear the change.
    root.hidden = false;
    const draft = drafts.get(prompt.id);
    const tried = prompt.retry
      ? lastUser.get(`${tab.profile} ${prompt.origin}`)
      : undefined;
    user.input.value = draft?.user ?? tried ?? '';
    password.input.value = draft?.password ?? '';
    const who = el('strong', {
      textContent: prompt.proxy ? prompt.origin : siteName(prompt.origin),
    });
    // The realm is the site's own words, so it isn't shown, as in Chrome:
    // it could pose as someone else.
    text.replaceChildren(
      ...(prompt.proxy ? ['The proxy '] : []),
      who,
      ' asks you to sign in.',
    );
    note.textContent = noteText(prompt);
    note.hidden = !note.textContent;
    if (hadFocus || options.mayFocus(prompt)) {
      (user.input.value ? password : user).input.focus();
    }
  }

  return {
    render(tab, tabs) {
      const prompt = tab?.signIn;
      if (shown?.tab === tab?.id && shown?.prompt.id === prompt?.id) return;
      keepDraft();
      const live = new Set(tabs.map((t) => t.signIn?.id));
      for (const id of drafts.keys()) if (!live.has(id)) drafts.delete(id);
      if (!tab || !prompt) clear();
      else show(tab, prompt);
    },
  };
}

/** A warning under the question, or '' for none. */
function noteText(prompt: SignInPrompt): string {
  if (prompt.retry) return "That user name or password didn't work. Try again.";
  if (prompt.plain) {
    return "This site's connection isn't private, so what you type here can be read on the way.";
  }
  return '';
}

/** A labelled field on the bar. */
function field(
  type: 'text' | 'password',
  name: string,
): { label: HTMLLabelElement; input: HTMLInputElement } {
  const input = el('input', {
    type,
    className: 'field small',
    autocomplete: 'off',
    spellcheck: false,
    maxLength: MAX_CREDENTIAL_LENGTH,
  });
  const label = el(
    'label',
    { className: 'browser-sign-in-field' },
    el('span', { textContent: name }),
    input,
  );
  return { label, input };
}
