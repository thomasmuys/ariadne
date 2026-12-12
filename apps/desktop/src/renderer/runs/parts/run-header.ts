import { isRunLive, type AgentRun } from '@ariadne/contracts';
import {
  agentLabel,
  gitLine,
  identityLine,
  needsSignIn,
  runBadge,
  whereLine,
} from '../state/run-text.ts';
import type { RunsContext } from './context.ts';
import { connectionSettings, statusOf } from '../../connection-checks.ts';
import { button, el } from '../../dom.ts';
import { createContinueHere } from './continue-here.ts';
import { cloudAgent } from '../state/cloud-text.ts';
import { hasIdentities } from '../../identities/identity-setup.ts';
import { createRunLimitLine } from '../../usage/run-limit-line.ts';
import { createRunTold, type RunTold, type RunToldLinks } from './run-told.ts';
import { createUsageLine } from '../../usage/usage-line.ts';

export interface RunHeader {
  readonly element: HTMLElement;
  render(run: AgentRun): void;
  /** The run is not known yet: says it is on its way. */
  loading(): void;
  failed(): void;
  setConnected(): void;
  /** What it was told; undefined where the window gives no links for it. */
  readonly told: RunTold | undefined;
}

interface RunHeaderOptions {
  context: RunsContext;
  /** Opens a run's task in the task view. */
  openTask?: ((id: string) => void) | undefined;
  /** A task's key and title, if the window knows the task. */
  taskOf?:
    ((id: string) => { key: string; title: string } | undefined) | undefined;
  /** Opens Settings at `target`, such as a connection's row. */
  openSettings?: ((target: string) => void) | undefined;
  /** Opens a web address, such as a cloud run's session. */
  openUrl?: ((url: string) => void) | undefined;
  /** The run the host sent back once stopped. */
  runChanged(run: AgentRun): void;
  /** For What it was told; left out, the header shows none. */
  toldLinks?: RunToldLinks | undefined;
}

/** The shown run's title, agent, folder, tokens, task, status and Stop button. */
export function createRunHeader({
  context,
  openTask,
  taskOf,
  openSettings,
  openUrl,
  runChanged,
  toldLinks,
}: RunHeaderOptions): RunHeader {
  const title = el('h2', { className: 'run-title' });
  // Announced as it changes: working, needs your answer, done.
  const status = el('span', { className: 'run-status' });
  status.setAttribute('role', 'status');
  const folder = el('p', { className: 'run-folder' });
  // Who the run works as, once the user has more than one identity.
  const identity = el('p', { className: 'run-folder run-identity' });
  identity.hidden = true;
  // The Git author and GitHub account, where its identity sets them.
  const git = el('p', { className: 'run-folder run-git' });
  git.hidden = true;
  // The tokens it took, by type, as each turn ends.
  const usage = createUsageLine({
    api: context.api,
    kind: 'run',
    className: 'run-folder run-usage',
    detailed: true,
  });
  // A run a plan's usage limit stopped: which one, and when it resets.
  const limit = createRunLimitLine({ api: context.api });
  // A run that stopped because its tool is signed out: where to sign in.
  let signInTarget = '';
  const signIn = button('Sign in…', () => openSettings?.(signInTarget), {
    className: 'small',
  });
  signIn.hidden = true;
  // A cloud run's session on claude.ai or Codex, to watch or steer from any device.
  let cloudUrl = '';
  const openCloud = button('Open in Claude', () => openUrl?.(cloudUrl), {
    className: 'small run-open-cloud',
  });
  openCloud.hidden = true;
  // Its command to go on with the session in a terminal here.
  const continueHere = createContinueHere(context);
  // The task the run is for, opening it in the task view.
  const task = el('button', { type: 'button', className: 'run-task' });
  task.hidden = true;
  task.addEventListener('click', () => {
    const id = task.dataset['taskId'];
    if (id) openTask?.(id);
  });
  const stop = createStop(context, runChanged);
  const told = toldLinks && createRunTold(context, toldLinks, runChanged);
  const element = el(
    'header',
    { className: 'run-head' },
    el(
      'div',
      { className: 'run-head-text' },
      title,
      folder,
      identity,
      git,
      usage.element,
      limit.element,
      ...(told ? [told.notice] : []),
      task,
      signIn,
      el(
        'div',
        { className: 'run-cloud-actions' },
        openCloud,
        continueHere.toggle,
        ...(told ? [told.toggle] : []),
      ),
      continueHere.panel,
      ...(told ? [told.panel] : []),
    ),
    status,
    stop,
  );

  return {
    element,
    render(run) {
      title.textContent = run.title;
      folder.textContent = whereLine(run);
      cloudUrl = run.cloudUrl ?? '';
      openCloud.hidden = cloudUrl === '' || !openUrl;
      openCloud.textContent = cloudAgent(run).open;
      continueHere.render(run);
      showWho(run, identity, git);
      signInTarget = connectionSettings(run.connection);
      signIn.hidden = !openSettings || !needsSignIn(run);
      signIn.setAttribute(
        'aria-label',
        `Sign in to ${agentLabel({ connection: run.connection, model: null })}${run.identity ? ` for ${run.identity.name}` : ''}`,
      );
      showTask(task, run, { openTask, taskOf });
      told?.render(run);
      usage.show(run.id);
      limit.show(run);
      const badge = runBadge(run);
      status.textContent = badge.text;
      status.className = `run-status ${badge.className}`;
      stop.hidden = !isRunLive(run.status) && run.status !== 'queued';
      stop.textContent = run.status === 'queued' ? 'Remove from queue' : 'Stop';
    },
    loading() {
      title.textContent = 'Loading…';
      status.textContent = '';
    },
    failed() {
      title.textContent = 'This run could not be loaded.';
    },
    told,
    setConnected() {
      told?.setConnected();
      stop.disabled = !context.connected;
      for (const line of [usage, limit]) if (context.connected) line.refresh();
    },
  };
}

/** Stop, or Remove from queue: ends the shown run. */
function createStop(
  context: RunsContext,
  runChanged: (run: AgentRun) => void,
): HTMLButtonElement {
  const stop = el('button', {
    type: 'button',
    className: 'run-stop',
    textContent: 'Stop',
  });
  stop.addEventListener('click', () => {
    const id = context.selected;
    if (!id) return;
    stop.disabled = true;
    context.api
      .call('runs.stop', { id })
      .then(runChanged)
      .catch(context.onError)
      .finally(() => (stop.disabled = !context.connected));
  });
  return stop;
}

/** Who the run works as, once there are identities, and its Git author. */
function showWho(run: AgentRun, identity: HTMLElement, git: HTMLElement): void {
  const who = identityLine(run, statusOf(run.connection)?.account);
  identity.hidden = !who || !hasIdentities();
  identity.textContent = who ?? '';
  const gitWho = gitLine(run);
  git.hidden = !gitWho;
  git.textContent = gitWho ?? '';
}

/** The task the run is for, named when the window knows it. */
function showTask(
  task: HTMLElement,
  run: AgentRun,
  { openTask, taskOf }: Pick<RunHeaderOptions, 'openTask' | 'taskOf'>,
): void {
  task.hidden = !run.taskId || !openTask;
  if (!run.taskId) return;
  const known = taskOf?.(run.taskId);
  task.dataset['taskId'] = run.taskId;
  task.textContent = known
    ? `For task ${known.key}: ${known.title || 'Untitled'}`
    : 'Open its task';
}
