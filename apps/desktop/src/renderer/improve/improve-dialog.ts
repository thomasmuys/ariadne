import {
  RunHarness,
  type AgentRun,
  type ImproveStatus,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import type { CommandRegistry } from '../commands/registry.ts';
import { agentChoices, onConnectionNames } from '../connection-names.ts';
import { el } from '../dom.ts';
import { errorText } from '../error-text.ts';
import { followHost, type FollowHostApi } from '../follow-host.ts';
import { modalDialog, setOthersInert } from '../modal.ts';
import { createPicker } from '../picker/picker.ts';
import { latestAnswer } from '../latest-answer.ts';

export type ImproveApi = Pick<AriadneBridge, 'call' | 'pickFolders'> &
  FollowHostApi;

/** The agent last used to improve Ariadne, kept for next time. */
export const IMPROVE_AGENT_KEY = 'ariadne:improve-agent';

export interface ImproveOptions {
  api: ImproveApi;
  /** Opens the run that was started, in the runs view. */
  openRun: (run: AgentRun) => void;
  /** The Ariadne project changed: the project home redraws. */
  changed: () => void;
  /** Where its Improve Ariadne command goes, enabled while `connected`. */
  commands: Pick<CommandRegistry, 'add'>;
  connected: () => boolean;
}

export interface Improve {
  /** Opens the Improve Ariadne dialog. */
  open(): void;
  /** True for the built-in Ariadne project. */
  isAriadne(projectId: string): boolean;
}

/**
 * Improve Ariadne: the user types an idea, and a run builds it in a branch
 * of Ariadne's own source. The first time, they choose the folder of their
 * clone, which makes the Ariadne project with its docs.
 */
export function createImprove({
  api,
  openRun,
  changed,
  commands,
  connected,
}: ImproveOptions): Improve {
  let status: ImproveStatus = { projectId: null, folder: null };
  /** Every status request and answer kept drops older answers. */
  const statuses = latestAnswer();
  let busy = false;
  const parts = layout();
  const { backdrop, idea, agent, start, error } = parts;
  document.body.append(backdrop);
  /** Where the keyboard goes back to when the dialog closes. */
  let opener: HTMLElement | null = null;

  function apply(next: ImproveStatus): void {
    statuses.drop();
    const moved = next.projectId !== status.projectId;
    status = next;
    render();
    if (moved) changed();
  }

  function refresh(): void {
    const asked = statuses.ask();
    api.call('improve.status').then(
      (next) => {
        if (!asked.stale()) apply(next);
      },
      () => {}, // Offline: the next connect asks again.
    );
  }

  function render(): void {
    renderFolder(parts, status.folder);
    renderStart();
  }

  function renderStart(): void {
    const ready = status.folder !== null && idea.value.trim() !== '';
    start.textContent = busy ? 'Starting…' : 'Start';
    // Stays focusable while busy (docs/lessons.md): presses are ignored.
    start.setAttribute('aria-disabled', String(busy || !ready));
    // A start on its way finishes in the dialog: it cannot be closed under it.
    parts.cancel.setAttribute('aria-disabled', String(busy));
  }

  function say(text: string): void {
    // Shown before it is filled, so screen readers announce the alert.
    error.hidden = !text;
    error.textContent = text;
  }

  function act(work: () => Promise<void>): void {
    if (busy) return;
    busy = true;
    say('');
    renderStart();
    work()
      .catch((reason: unknown) => say(errorText(reason)))
      .finally(() => {
        busy = false;
        renderStart();
      });
  }

  const chooseFolder = () =>
    act(async () => {
      const [path] = await api.pickFolders();
      if (path === undefined) return;
      apply(await api.call('improve.setFolder', { path }));
      if (!backdrop.hidden) idea.focus();
    });

  function submit(): void {
    if (start.getAttribute('aria-disabled') === 'true') {
      if (!busy && status.folder === null)
        say('Choose the folder of Ariadne’s source first.');
      return;
    }
    const text = idea.value.trim();
    const harness = RunHarness.parse(agent.value);
    localStorage.setItem(IMPROVE_AGENT_KEY, harness);
    act(async () => {
      const { run } = await api.call('improve.start', { idea: text, harness });
      // Clear only what was sent; the user may have typed more meanwhile.
      if (idea.value.trim() === text) idea.value = '';
      busy = false;
      close();
      openRun(run);
    });
  }

  function open(): void {
    if (!backdrop.hidden) return;
    const active = document.activeElement;
    opener = active instanceof HTMLElement ? active : null;
    say('');
    const saved = RunHarness.safeParse(localStorage.getItem(IMPROVE_AGENT_KEY));
    if (saved.success) agent.value = saved.data;
    backdrop.hidden = false;
    setOthersInert(backdrop, true);
    // Before the host is up, the connect loads it instead.
    if (host.connected()) refresh();
    render();
    (status.folder === null ? parts.chooseFolder : idea).focus();
  }

  function close(): void {
    if (backdrop.hidden || busy) return;
    backdrop.hidden = true;
    setOthersInert(backdrop, false);
    if (opener?.isConnected) opener.focus();
    opener = null;
  }

  parts.chooseFolder.addEventListener('click', chooseFolder);
  parts.cancel.addEventListener('click', close);
  start.addEventListener('click', submit);
  idea.addEventListener('input', renderStart);
  bindKeys(parts, { submit, close });
  // A deleted project or unlinked folder ends the Ariadne project.
  const host = followHost(api, { load: refresh, events: ['projects.changed'] });
  commands.add({
    id: 'improve.open',
    title: 'Improve Ariadne',
    keywords: ['source', 'folder', 'feedback'],
    enabled: connected,
    run: open,
  });

  return {
    open,
    isAriadne: (projectId) => projectId === status.projectId,
  };
}

/** The dialog's parts, made once. */
function layout() {
  const title = el('h2', {
    className: 'dialog-title',
    id: 'improve-title',
    textContent: 'Improve Ariadne',
  });
  const folderText = el('span', { className: 'improve-folder-path' });
  const chooseFolder = el('button', {
    type: 'button',
    className: 'small',
    textContent: 'Choose folder…',
  });
  const setupHint = el('p', {
    className: 'hint',
    textContent:
      'Choose the folder you cloned Ariadne’s source into. Ariadne adds it as a project, with its docs as pages.',
  });
  const idea = el('textarea', {
    className: 'improve-idea',
    id: 'improve-idea',
    rows: 5,
    placeholder: 'Describe the change. (Ctrl+Enter to start)',
  });
  const agent = createPicker({
    className: 'field improve-agent',
    choices: agentChoices(),
  });
  agent.id = 'improve-agent';
  // Each agent by its connection's name; what is picked stays.
  onConnectionNames(() => agent.setChoices(agentChoices()));
  const error = el('p', { className: 'improve-error' });
  error.setAttribute('role', 'alert');
  error.hidden = true;
  const cancel = el('button', { type: 'button', textContent: 'Cancel' });
  const start = el('button', {
    type: 'button',
    className: 'primary',
    textContent: 'Start',
  });
  const backdrop = modalDialog(
    title.id,
    title,
    el(
      'p',
      {},
      'An agent builds your idea in Ariadne’s source, on a branch of its own. When it stops, review its changes in the run and open the pull request from there.',
    ),
    el(
      'div',
      { className: 'improve-folder' },
      el('span', { className: 'improve-label', textContent: 'Source folder' }),
      folderText,
      chooseFolder,
    ),
    setupHint,
    el('label', { htmlFor: idea.id, textContent: 'What should change?' }),
    idea,
    el(
      'div',
      { className: 'improve-agent-field' },
      el('label', { htmlFor: agent.id, textContent: 'Agent' }),
      agent,
    ),
    error,
    el('div', { className: 'dialog-actions' }, cancel, start),
  );
  backdrop.classList.add('improve-backdrop');
  backdrop.querySelector('.dialog')?.classList.add('improve-dialog');
  return {
    backdrop,
    folderText,
    chooseFolder,
    setupHint,
    idea,
    agent,
    error,
    cancel,
    start,
  };
}

/** The source folder line: the folder, or that none is chosen yet. */
function renderFolder(
  parts: Pick<
    ReturnType<typeof layout>,
    'folderText' | 'chooseFolder' | 'setupHint'
  >,
  folder: string | null,
): void {
  parts.folderText.textContent = folder ?? 'Not chosen yet.';
  parts.folderText.title = folder ?? '';
  parts.chooseFolder.textContent = folder ? 'Change…' : 'Choose folder…';
  parts.chooseFolder.setAttribute(
    'aria-label',
    // The name starts with the visible text, for voice control.
    folder ? 'Change source folder' : 'Choose folder for the source',
  );
  parts.setupHint.hidden = folder !== null;
}

/** Ctrl+Enter in the idea starts; Escape and a click outside close. */
function bindKeys(
  { backdrop, idea }: Pick<ReturnType<typeof layout>, 'backdrop' | 'idea'>,
  actions: { submit(): void; close(): void },
): void {
  idea.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      actions.submit();
    }
  });
  backdrop.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    actions.close();
  });
  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) actions.close();
  });
}
