import {
  CONNECTION_DEFAULT_NAMES,
  connectionHarness,
  type ConnectionFix,
  type ConnectionId,
  type HostEvent,
  type SignInProgress,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../ipc.ts';
import { armOnce } from './armed-button.ts';
import { signInAnchor } from './connection-checks.ts';
import { el } from './dom.ts';
import { errorText } from './error-text.ts';
import { latestAnswer } from './latest-answer.ts';

/**
 * Signing a connection in and out from its row in Settings › AI ›
 * Connections, for the tools Ariadne can do that for (Claude Code and
 * Codex). Sign in starts the tool's own sign-in in the background service,
 * which opens the browser; this part says to finish there, offers the
 * page in case the browser did not open, takes a code the page shows,
 * and says how it ended. It lives as long as the row, so a check that
 * redraws the row's buttons never takes a running sign-in away, and it
 * follows a sign-in started in another window too.
 */

/** What the part uses of the window's bridge. */
export type SignInApi = Pick<
  AriadneBridge,
  'call' | 'copyText' | 'onHostEvent' | 'onHostState' | 'openExternal'
>;

export interface SignInPart {
  readonly element: HTMLElement;
  /**
   * Starts the sign-in, or shows the one running. `command` is the same
   * step for a terminal, offered if it fails.
   */
  start(command: string): void;
  /** Says the connection was signed out. */
  signedOut(): void;
  /** Stops following sign-in events. */
  dispose(): void;
}

export interface SignInOptions {
  /** Gets a sign-in that ended well, so the row is checked again. */
  onDone: () => void;
}

/** What a sign-in part signs in, and how it reaches the host. */
export interface SignInTarget {
  /** A key for the code field's id. */
  key: string;
  /** The tool's name, for what the part says. */
  name: string;
  start(): Promise<SignInProgress>;
  stop(): Promise<unknown>;
  code(code: string): Promise<unknown>;
  /** The sign-in a host event carries for this target, if it does. */
  pick(event: HostEvent): SignInProgress | undefined;
  /** What the part says while the tool waits on the browser with a page. */
  waiting?: (signIn: SignInProgress) => string;
}

/** The part for connection `id`'s row. */
export function createSignIn(
  api: SignInApi,
  id: ConnectionId,
  options: SignInOptions,
): SignInPart {
  return createSignInFor(
    api,
    {
      key: `connection-${id}`,
      name: CONNECTION_DEFAULT_NAMES[connectionHarness(id)],
      start: () => api.call('connections.signIn', { id }),
      stop: () => api.call('connections.signInStop', { id }),
      code: (code) => api.call('connections.signInCode', { id, code }),
      pick: (event) =>
        event.event === 'connections.signIn' && event.data.id === id
          ? event.data
          : undefined,
    },
    options,
  );
}

/** The part for any sign-in Ariadne runs for the user. */
export function createSignInFor(
  api: SignInApi,
  target: SignInTarget,
  options: SignInOptions,
): SignInPart {
  const view = new SignInView(api, target, options);
  return {
    element: view.element,
    start: (command) => view.start(command),
    signedOut: () => view.signedOut(),
    dispose: () => view.dispose(),
  };
}

class SignInView {
  readonly #api: SignInApi;
  readonly #target: SignInTarget;
  readonly #options: SignInOptions;
  readonly #name: string;
  // Focus waits here when the button it was on goes away.
  readonly #said = el('p', { className: 'ai-sign-in-said', tabIndex: -1 });
  readonly #page = el('button', {
    type: 'button',
    className: 'small',
    textContent: 'Open the sign-in page',
  });
  readonly #code = new CodeForm();
  readonly #stop = el('button', {
    type: 'button',
    className: 'quiet small',
    textContent: 'Stop',
  });
  readonly #close = el('button', {
    type: 'button',
    className: 'quiet small',
    textContent: 'Close',
  });
  readonly #actions = el('div', { className: 'ai-sign-in-actions' });
  readonly #terminal = el('code');
  readonly #copied = el('span', { className: 'ai-sub-copied' });
  readonly #instead: HTMLElement;
  readonly #log = el('pre', { className: 'ai-install-log' });
  readonly #details: HTMLDetailsElement;
  readonly element: HTMLElement;
  readonly #stopFollowing: () => void;
  /** Stops watching the host, which only a waiting sign-in does. */
  #stopWatching: (() => void) | undefined;
  /** The page the running sign-in printed. */
  #url: string | null = null;
  /** Starts ask anew and events drop them, so an older answer changes nothing. */
  readonly #starts = latestAnswer();
  #waiting = false;

  constructor(api: SignInApi, target: SignInTarget, options: SignInOptions) {
    this.#api = api;
    this.#target = target;
    this.#options = options;
    this.#name = target.name;
    this.#said.setAttribute('role', 'status');
    this.#copied.setAttribute('role', 'status');
    const copy = el('button', {
      type: 'button',
      className: 'quiet small',
      textContent: 'Copy',
    });
    copy.setAttribute('aria-label', 'Copy the sign-in command');
    this.#instead = el(
      'p',
      { className: 'ai-sub-fix', hidden: true },
      'Or sign in in a terminal: ',
      this.#terminal,
      copy,
      this.#copied,
    );
    this.#details = el(
      'details',
      { className: 'ai-install-details', hidden: true },
      el('summary', { textContent: `What ${this.#name} printed` }),
      this.#log,
    );
    this.element = el(
      'div',
      { className: 'ai-install ai-sign-in', hidden: true },
      this.#said,
      this.#code.element(target.key),
      this.#actions,
      this.#instead,
      this.#details,
    );
    copy.addEventListener('click', () => this.#copy());
    this.#page.addEventListener('click', () => {
      if (this.#url) void api.openExternal(this.#url);
    });
    this.#stop.addEventListener('click', () => {
      target
        .stop()
        .catch((error: unknown) => (this.#said.textContent = errorText(error)));
    });
    this.#close.addEventListener('click', () => this.#hide());
    this.#code.onSend((code) => target.code(code));
    this.#stopFollowing = this.#follow();
  }

  start(command: string): void {
    this.#terminal.textContent = command;
    if (this.#waiting) return;
    const asked = this.#starts.ask();
    this.element.hidden = false;
    this.#instead.hidden = true;
    this.#copied.textContent = '';
    this.#said.textContent = `Starting ${this.#name}'s sign-in…`;
    delete this.#said.dataset['state'];
    this.#actions.replaceChildren();
    this.#details.hidden = true;
    this.#target.start().then(
      (signIn) => {
        // An event about it may have come first, and is newer.
        if (!asked.stale()) this.#show(signIn);
      },
      (error: unknown) => {
        if (!asked.stale()) this.#fail(errorText(error));
      },
    );
  }

  dispose(): void {
    this.#stopFollowing();
    this.#setWaiting(false);
  }

  /** Follows this target's sign-ins, wherever they were started. */
  #follow(): () => void {
    return this.#api.onHostEvent((event) => {
      const signIn = this.#target.pick(event);
      if (!signIn) return;
      this.#starts.drop();
      this.#show(signIn);
    });
  }

  /**
   * Notes whether a sign-in waits, and watches the host meanwhile: one
   * that stops or restarts never says how the sign-in ended. Only then, so
   * every row doesn't hold a listener for good.
   */
  #setWaiting(waiting: boolean): void {
    this.#waiting = waiting;
    if (!waiting) {
      this.#stopWatching?.();
      this.#stopWatching = undefined;
      return;
    }
    this.#stopWatching ??= this.#api.onHostState((state) => {
      if (state.status !== 'connected')
        this.#fail(
          'Ariadne lost touch with its background service during the sign-in. Sign in again in a moment.',
        );
    });
  }

  #show(signIn: SignInProgress): void {
    const had = this.#hasFocus();
    this.element.hidden = false;
    this.#url = signIn.url;
    this.#setWaiting(signIn.state === 'waiting');
    this.#log.textContent = signIn.text;
    this.#details.hidden = !signIn.text;
    delete this.#said.dataset['state'];
    this.#instead.hidden =
      signIn.state !== 'failed' || !this.#terminal.textContent;
    if (signIn.state === 'waiting') {
      this.#said.textContent = signIn.url
        ? (this.#target.waiting?.(signIn) ??
          `Finish signing in to ${this.#name} in your browser. If it did not open, open the page here.`)
        : `Starting ${this.#name}'s sign-in…`;
      // Kept, not redrawn, so a code being typed stays.
      this.#code.show(signIn.takesCode && Boolean(signIn.url));
      this.#actions.replaceChildren(
        ...(signIn.url ? [this.#page] : []),
        this.#stop,
      );
      this.#keepFocus(had, signIn.url ? this.#page : this.#said);
      return;
    }
    this.#code.show(false);
    this.#said.textContent = ENDED[signIn.state](this.#name);
    this.#said.dataset['state'] = signIn.state === 'done' ? 'ok' : 'failed';
    this.#details.open = signIn.state === 'failed' && Boolean(signIn.text);
    this.#actions.replaceChildren(this.#close);
    this.#keepFocus(had, this.#close);
    if (signIn.state === 'done') this.#options.onDone();
  }

  /** Says the connection was signed out, which the row's redraw can't. */
  signedOut(): void {
    this.#starts.drop();
    this.#setWaiting(false);
    this.element.hidden = false;
    this.#code.show(false);
    this.#instead.hidden = true;
    this.#details.hidden = true;
    this.#said.textContent = `Signed out of ${this.#name}.`;
    this.#said.dataset['state'] = 'ok';
    this.#actions.replaceChildren(this.#close);
  }

  /** Says why the sign-in can't go on, with Close. */
  #fail(text: string): void {
    const had = this.#hasFocus();
    this.element.hidden = false;
    this.#setWaiting(false);
    this.#code.show(false);
    this.#instead.hidden = !this.#terminal.textContent;
    this.#said.textContent = text;
    this.#said.dataset['state'] = 'failed';
    this.#actions.replaceChildren(this.#close);
    this.#keepFocus(had, this.#close);
  }

  #hide(): void {
    const had = this.#hasFocus();
    this.element.hidden = true;
    const row = this.element.parentElement;
    if (had)
      (
        row?.querySelector<HTMLElement>('[data-sign-in]') ??
        row?.querySelector<HTMLElement>('.ai-sub-name')
      )?.focus();
  }

  #copy(): void {
    this.#api.copyText(this.#terminal.textContent).then(
      () => (this.#copied.textContent = 'Copied. Run it in a terminal.'),
      () => (this.#copied.textContent = 'Select the command to copy it.'),
    );
  }

  #hasFocus(): boolean {
    return this.element.contains(document.activeElement);
  }

  /** Puts the keyboard on `target` if it was in the part. */
  #keepFocus(had: boolean, target: HTMLElement): void {
    if (had && !this.#hasFocus()) target.focus();
  }
}

/** What the part says once a sign-in ended. */
const ENDED: Record<
  Exclude<SignInProgress['state'], 'waiting'>,
  (name: string) => string
> = {
  done: (name) => `Signed in to ${name}.`,
  stopped: () => 'Sign-in stopped.',
  failed: (name) =>
    `The sign-in did not finish. See what ${name} printed, then try again.`,
};

/** Where the user pastes a code the sign-in page shows. */
class CodeForm {
  readonly #field = el('input', {
    type: 'text',
    className: 'field ai-sign-in-code',
    autocomplete: 'off',
    spellcheck: false,
  });
  readonly #said = el('span', { className: 'ai-sub-copied' });
  #form: HTMLFormElement | undefined;

  element(key: string): HTMLFormElement {
    this.#field.id = `${key}-code`;
    this.#said.setAttribute('role', 'status');
    const send = el('button', {
      type: 'submit',
      className: 'small',
      textContent: 'Send code',
    });
    this.#form = el(
      'form',
      { className: 'ai-sign-in-form', hidden: true },
      el('label', {
        htmlFor: this.#field.id,
        textContent: 'If the page shows a code, paste it here',
      }),
      el('div', { className: 'ai-sign-in-row' }, this.#field, send, this.#said),
    );
    return this.#form;
  }

  /** Shows or hides the form; hiding forgets what was typed. */
  show(shown: boolean): void {
    if (!this.#form) return;
    this.#form.hidden = !shown;
    if (shown) return;
    this.#field.value = '';
    this.#said.textContent = '';
  }

  onSend(send: (code: string) => Promise<unknown>): void {
    this.#form?.addEventListener('submit', (event) => {
      event.preventDefault();
      const code = this.#field.value.trim();
      if (!code) return;
      this.#said.textContent = 'Sending…';
      send(code).then(
        () => {
          this.#field.value = '';
          this.#said.textContent = 'Sent. It finishes signing in.';
        },
        (error: unknown) => (this.#said.textContent = errorText(error)),
      );
    });
  }
}

/** A fix that signs a connection in or out from Settings. */
export type SignInFix = Extract<ConnectionFix, { kind: 'signIn' | 'signOut' }>;

/**
 * The row's Sign in or Sign out button. Sign out asks for a second press:
 * runs and replies on the connection stop working until it is signed in
 * again.
 */
export function signInButton(
  api: Pick<AriadneBridge, 'call'>,
  fix: SignInFix,
  {
    id,
    part,
    onSignedOut,
  }: { id: ConnectionId; part: SignInPart; onSignedOut: () => void },
): HTMLElement {
  if (fix.kind === 'signIn') {
    const button = el('button', {
      type: 'button',
      className: 'primary small',
      textContent: 'Sign in',
    });
    button.dataset['key'] = 'signIn';
    button.dataset['signIn'] = '';
    // Where Sign in links elsewhere in the app land (`connectionSettings`).
    button.id = signInAnchor(id);
    button.addEventListener('click', () => part.start(fix.command));
    return button;
  }
  const said = el('span', { className: 'ai-sub-copied' });
  said.setAttribute('role', 'status');
  const button = el('button', {
    type: 'button',
    className: 'quiet small',
    textContent: 'Sign out',
  });
  button.dataset['key'] = 'signOut';
  armOnce(button, {
    armedText: 'Sign out? Runs on it stop until you sign in',
    onConfirm: () => {
      said.textContent = 'Signing out…';
      api.call('connections.signOut', { id }).then(
        () => {
          said.textContent = '';
          part.signedOut();
          onSignedOut();
        },
        (error: unknown) => (said.textContent = errorText(error)),
      );
    },
  });
  return el('span', { className: 'ai-sub-fix' }, button, said);
}
