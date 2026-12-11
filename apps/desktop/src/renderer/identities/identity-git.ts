import {
  IdentityGitInput,
  type Identity,
  type IdentityGit,
  type IdentitySetup,
  type SignInProgress,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { createSignInFor, type SignInPart } from '../ai-sign-in.ts';
import { armOnce } from '../armed-button.ts';
import { el } from '../dom.ts';
import { errorText } from '../error-text.ts';

/**
 * The Git and GitHub part of an identity in Settings › Identities: the Git
 * author its runs commit as, the GitHub account they push and open pull
 * requests as (with GitHub's own sign-in, in a folder of the identity's
 * own), and an SSH key for pushing over SSH. Empty keeps the computer's.
 */

type Field = keyof IdentityGit;

const FIELDS: {
  field: Field;
  label: string;
  placeholder: string;
  type: 'text' | 'email';
}[] = [
  {
    field: 'name',
    label: 'Git name',
    placeholder: 'Your computer’s',
    type: 'text',
  },
  {
    field: 'email',
    label: 'Git email',
    placeholder: 'Your computer’s',
    type: 'email',
  },
  {
    field: 'github',
    label: 'GitHub account',
    placeholder: 'Filled in when you sign in',
    type: 'text',
  },
  {
    field: 'sshKey',
    label: 'SSH key file',
    placeholder: 'Your computer’s keys',
    type: 'text',
  },
];

/** What the Git part needs from its section. */
export interface GitFieldsContext {
  api: AriadneBridge;
  send: (call: () => Promise<IdentitySetup>) => Promise<unknown>;
  fail: (error: unknown) => void;
}

/** The one-time code `gh` printed, if it did. */
export function oneTimeCode(text: string): string | undefined {
  return /one-time code: ([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(
    text.slice(0, 4000),
  )?.[1];
}

/**
 * The GitHub sign-in part of identity `id`. The section keeps one per
 * identity for the window's life, so a redraw never takes a running
 * sign-in away.
 */
export function createGitHubSignIn(api: AriadneBridge, id: string): SignInPart {
  return createSignInFor(
    api,
    {
      key: `identity-${id}-github`,
      name: 'GitHub',
      start: () => api.call('identities.gitHubSignIn', { id }),
      stop: () => api.call('identities.gitHubSignInStop', { id }),
      code: () => Promise.resolve(),
      pick: (event) =>
        event.event === 'identities.gitHubSignIn' && event.data.id === id
          ? event.data
          : undefined,
      waiting: (signIn: SignInProgress) => {
        const code = oneTimeCode(signIn.text);
        return code
          ? `Open GitHub’s sign-in page and enter the code ${code}. Sign in with the account this identity works as.`
          : 'Open GitHub’s sign-in page to finish signing in.';
      },
    },
    // The sign-in fills in the account; the host says so to every window.
    { onDone: () => undefined },
  );
}

/** The Git and GitHub fields of `identity`'s row. */
export function gitFields(
  identity: Identity,
  context: GitFieldsContext,
  signIn: SignInPart,
): HTMLElement {
  const fields = FIELDS.map((spec) => textField(identity, spec, context));
  const signInButton = el('button', {
    type: 'button',
    className: 'small',
    textContent: 'Sign in to GitHub',
  });
  signInButton.dataset.focusKey = `${identity.id}:github-sign-in`;
  signInButton.setAttribute(
    'aria-label',
    `Sign in to GitHub, ${identity.name}`,
  );
  signInButton.dataset['signIn'] = '';
  signInButton.addEventListener('click', () => signIn.start(''));
  const actions = el(
    'div',
    { className: 'identity-git-actions' },
    signInButton,
  );
  const login = identity.git.github;
  if (login !== null)
    actions.append(signOutButton(identity, login, context, signIn));
  return el(
    'div',
    { className: 'identity-git' },
    el('div', { className: 'identity-connections' }, ...fields),
    actions,
    signIn.element,
  );
}

function textField(
  identity: Identity,
  { field, label, placeholder, type }: (typeof FIELDS)[number],
  { api, send, fail }: GitFieldsContext,
): HTMLElement {
  const saved = identity.git[field] ?? '';
  const input = el('input', {
    type,
    className: 'field',
    id: `identity-${identity.id}-git-${field}`,
    value: saved,
    placeholder,
    spellcheck: false,
    autocomplete: 'off',
  });
  input.dataset.focusKey = `${identity.id}:git-${field}`;
  const save = () => {
    if (input.value.trim() === saved) return;
    const parsed = IdentityGitInput.shape[field].safeParse(input.value);
    if (!parsed.success) {
      fail(new Error(parsed.error.issues[0]?.message ?? 'Check that field'));
      return;
    }
    void send(() =>
      api.call('identities.update', {
        id: identity.id,
        git: { [field]: input.value },
      }),
    );
  };
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      save();
    } else if (event.key === 'Escape') input.value = saved;
  });
  input.addEventListener('blur', save);
  return el(
    'div',
    { className: 'ai-field' },
    el('label', { htmlFor: input.id, textContent: label }),
    input,
  );
}

/**
 * Sign out asks for a second press: the identity's runs can't push until
 * it signs in again.
 */
function signOutButton(
  identity: Identity,
  login: string,
  { api, fail }: GitFieldsContext,
  signIn: SignInPart,
): HTMLElement {
  const said = el('span', { className: 'ai-sub-copied' });
  said.setAttribute('role', 'status');
  const button = el('button', {
    type: 'button',
    className: 'quiet small',
    textContent: 'Sign out',
  });
  button.dataset.focusKey = `${identity.id}:github-sign-out`;
  button.setAttribute(
    'aria-label',
    `Sign out ${login} from GitHub, ${identity.name}`,
  );
  armOnce(button, {
    armedText: 'Sign out? Its runs can’t push until you sign in',
    onConfirm: () => {
      said.textContent = 'Signing out…';
      api.call('identities.gitHubSignOut', { id: identity.id }).then(
        () => {
          said.textContent = '';
          signIn.signedOut();
        },
        (error: unknown) => {
          said.textContent = errorText(error);
          // Also where a redraw can't take it away.
          fail(error);
        },
      );
    },
  });
  return el('span', { className: 'ai-sub-fix' }, button, said);
}
