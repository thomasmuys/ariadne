import {
  CONNECTION_DEFAULT_NAMES,
  type ConnectionFix,
  type InstallPlan,
  type InstallResult,
  type InstallTool,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../ipc.ts';
import { el } from './dom.ts';
import { errorText } from './error-text.ts';
import { latestAnswer, type Asked } from './latest-answer.ts';

/**
 * Installing or updating a connection's tool from its row in Settings ›
 * AI › Connections. The row's Install or Update button opens this part
 * below the row's fixes: it says what will run and where the tool goes,
 * runs it once the user agrees, shows what the installer prints while it
 * works, and the result. It lives as long as the row, so a check that
 * redraws the row's fixes never takes a running install away.
 */

/** A fix that installs or updates a tool. */
export type RunFix = Extract<ConnectionFix, { kind: 'run' }>;

/** What the part uses of the window's bridge. */
export type ToolInstallApi = Pick<
  AriadneBridge,
  'call' | 'copyText' | 'onHostEvent' | 'onHostState'
>;

export interface ToolInstallPart {
  readonly element: HTMLElement;
  /** Shows what `fix` would run and asks before running it. */
  open(fix: RunFix): void;
  /** Whether an install is running, so the row's button waits. */
  busy(): boolean;
  /** Stops following installer output. */
  dispose(): void;
}

/** The words on a row's button for `fix`. */
export function runFixLabel(fix: RunFix): string {
  const name = CONNECTION_DEFAULT_NAMES[fix.tool];
  if (fix.action === 'install') return `Install ${name}…`;
  return fix.version ? `Update to ${fix.version}…` : `Update ${name}…`;
}

/** Most of the installer's output the part keeps on screen. */
const MAX_SHOWN_LOG_CHARS = 32_000;

export interface ToolInstallOptions {
  /**
   * Gets each result, after which the row's connection is checked again
   * (and, once installed, asks to sign in).
   */
  onDone: (result: InstallResult) => void;
  /** Takes the keyboard when the part closes with it inside. */
  onClose: () => void;
}

/** The part for one row. */
export function createToolInstall(
  api: ToolInstallApi,
  options: ToolInstallOptions,
): ToolInstallPart {
  const part = new InstallPart(api, options);
  return {
    element: part.element,
    open: (fix) => part.open(fix),
    busy: () => part.running,
    dispose: () => part.stopFollowing(),
  };
}

class InstallPart {
  // Focus waits here while the installer runs, when its button is gone.
  readonly #said = el('p', { className: 'ai-install-said', tabIndex: -1 });
  readonly #command = el('code', { className: 'ai-install-command' });
  readonly #where = el('p', { className: 'ai-install-where' });
  readonly #actions = el('div', { className: 'ai-install-actions' });
  readonly #latest = el('p', { className: 'ai-install-latest' });
  readonly #log = el('pre', { className: 'ai-install-log' });
  readonly #details = el(
    'details',
    { className: 'ai-install-details', hidden: true },
    el('summary', { textContent: 'What the installer printed' }),
    this.#log,
  );
  readonly element = el(
    'div',
    { className: 'ai-install', hidden: true },
    this.#said,
    this.#command,
    this.#where,
    this.#actions,
    this.#latest,
    this.#details,
  );
  readonly #api: ToolInstallApi;
  readonly #options: ToolInstallOptions;
  /** Each opening asks anew, so an answer for an older one changes nothing. */
  readonly #openings = latestAnswer();
  running = false;
  #following: (() => void) | undefined;

  constructor(api: ToolInstallApi, options: ToolInstallOptions) {
    this.#api = api;
    this.#options = options;
    this.#said.setAttribute('role', 'status');
  }

  open(fix: RunFix): void {
    if (this.running) return;
    const mine = this.#openings.ask();
    this.#reset();
    this.element.hidden = false;
    this.#said.textContent = 'Checking what will run…';
    this.#api
      .call('connections.installPlan', { tool: fix.tool, action: fix.action })
      .then(
        (plan) => {
          if (!mine.stale()) this.#showPlan(plan, mine);
        },
        (error: unknown) => {
          if (mine.stale()) return;
          this.#said.textContent = `Ariadne could not check how to install it: ${errorText(error)}`;
          this.#actions.replaceChildren(this.#closeButton('Close'));
        },
      );
  }

  stopFollowing(): void {
    this.#following?.();
    this.#following = undefined;
  }

  #reset(): void {
    delete this.#said.dataset['state'];
    this.#show(this.#command, '');
    this.#show(this.#where, '');
    this.#show(this.#latest, '');
    this.#actions.replaceChildren();
    this.#log.textContent = '';
    this.#details.hidden = true;
    this.#details.open = false;
  }

  /** Sets a line's text, and hides it when there is none. */
  #show(line: HTMLElement, text: string): void {
    line.textContent = text;
    line.hidden = !text;
  }

  #close(): void {
    const hadFocus = this.element.contains(document.activeElement);
    this.#openings.drop();
    this.element.hidden = true;
    this.#reset();
    if (hadFocus) this.#options.onClose();
  }

  #showPlan(plan: InstallPlan, mine: Asked): void {
    const name = CONNECTION_DEFAULT_NAMES[plan.tool];
    const verb = plan.action === 'install' ? 'Install' : 'Update';
    if (plan.blocked !== null || plan.command === null) {
      this.#said.textContent = plan.blocked ?? '';
      this.#show(this.#command, plan.manual);
      this.#actions.replaceChildren(
        this.#copyPart(plan.manual),
        this.#closeButton('Close'),
      );
      return;
    }
    this.#said.textContent = `${verb} ${name} with ${plan.how}? Ariadne will run:`;
    this.#show(this.#command, plan.command);
    this.#show(
      this.#where,
      `${plan.where ? `It goes in ${plan.where}. ` : ''}No admin rights are needed. It downloads the tool, which can take a minute or two.`,
    );
    const go = el('button', {
      type: 'button',
      className: 'primary small',
      textContent: verb,
    });
    go.dataset['key'] = 'install-go';
    go.addEventListener('click', () => {
      if (!mine.stale()) this.#run(plan);
    });
    this.#actions.replaceChildren(go, this.#closeButton('Cancel'));
    go.focus();
  }

  #run(plan: InstallPlan): void {
    const mine = this.#openings.last();
    this.running = true;
    const hadFocus = this.element.contains(document.activeElement);
    this.#actions.replaceChildren();
    if (hadFocus) this.#said.focus();
    this.#where.hidden = true;
    this.#said.textContent = `${plan.action === 'install' ? 'Installing' : 'Updating'} ${CONNECTION_DEFAULT_NAMES[plan.tool]}…`;
    this.#details.hidden = false;
    const finish = (result: InstallResult) => {
      this.running = false;
      this.stopFollowing();
      if (!mine.stale()) this.#showResult(plan, result);
    };
    // Followed before asking, so no output or result is missed.
    this.#follow(plan.tool, finish);
    this.#api
      .call('connections.install', { tool: plan.tool, action: plan.action })
      .catch((error: unknown) =>
        finish({ ok: false, text: errorText(error), version: null, log: '' }),
      );
  }

  /**
   * Shows what the installer for `tool` prints, as it comes, and hands its
   * result to `finish`.
   */
  #follow(tool: InstallTool, finish: (result: InstallResult) => void): void {
    this.stopFollowing();
    // A host that stops or restarts never says how the install ended.
    const stopState = this.#api.onHostState((state) => {
      if (state.status !== 'connected')
        finish({
          ok: false,
          text: 'Ariadne lost touch with its background service while installing. Check again in a moment to see whether the tool is installed.',
          version: null,
          log: '',
        });
    });
    const stopEvents = this.#api.onHostEvent((event) => {
      if (event.event === 'connections.installDone') {
        if (event.data.tool === tool) finish(event.data.result);
        return;
      }
      if (
        event.event !== 'connections.installOutput' ||
        event.data.tool !== tool
      )
        return;
      this.#log.textContent = (this.#log.textContent + event.data.text).slice(
        -MAX_SHOWN_LOG_CHARS,
      );
      const last = event.data.text
        .split('\n')
        .filter((line) => line.trim())
        .at(-1);
      if (last) this.#show(this.#latest, last.trim());
    });
    this.#following = () => {
      stopState();
      stopEvents();
    };
  }

  #showResult(plan: InstallPlan, result: InstallResult): void {
    this.#said.textContent =
      result.ok && plan.action === 'install'
        ? `${result.text} Sign in to it next.`
        : result.text;
    this.#said.dataset['state'] = result.ok ? 'ok' : 'failed';
    this.#show(this.#latest, '');
    // What ran matters while deciding; after, only how it went does.
    if (result.ok) this.#show(this.#command, '');
    // The host's copy is the whole end of the log; events may have missed
    // the start, from before this window followed them.
    if (result.log) this.#log.textContent = result.log;
    this.#details.hidden = !this.#log.textContent;
    this.#details.open = !result.ok && Boolean(this.#log.textContent);
    const keepFocus = this.element.contains(document.activeElement);
    const closing = this.#closeButton('Close');
    this.#actions.replaceChildren(closing);
    if (keepFocus) closing.focus();
    this.#options.onDone(result);
  }

  #closeButton(text: string): HTMLButtonElement {
    const button = el('button', {
      type: 'button',
      className: 'quiet small',
      textContent: text,
    });
    button.dataset['key'] = 'install-close';
    button.addEventListener('click', () => this.#close());
    return button;
  }

  #copyPart(text: string): HTMLElement {
    const copied = el('span', { className: 'ai-sub-copied' });
    copied.setAttribute('role', 'status');
    const button = el('button', {
      type: 'button',
      className: 'small',
      textContent: 'Copy',
    });
    button.setAttribute('aria-label', `Copy ${text}`);
    button.addEventListener('click', () => {
      this.#api.copyText(text).then(
        () => (copied.textContent = 'Copied. Run it in a terminal.'),
        () => (copied.textContent = 'Select the command to copy it.'),
      );
    });
    return el('span', { className: 'ai-sub-fix' }, button, copied);
  }
}
