import {
  isRunLive,
  MAX_RUN_QUEUE_LIMIT,
  RunId,
  RunPermissionMode,
  type AgentRun,
  type Project,
  type RunEvent,
  type RunReviewDetails,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../ipc.ts';
import {
  PERMISSION_MODE_LABEL,
  prettyInput,
  runBadge,
  RunEvents,
  RunList,
  runTime,
  splitDiff,
  toolSummary,
  toReview,
} from './runs.ts';

export const RUN_KEY = 'ariadne:run';

export interface RunsViewOptions {
  root: HTMLElement;
  api: Pick<AriadneBridge, 'call' | 'onHostEvent' | 'watchRuns'>;
  projects: () => readonly Project[];
  /** The project the sidebar shows, or undefined for all of them. */
  selectedProject: () => string | undefined;
  /** Opens the projects list, to link a folder. */
  editProjects: () => void;
  /** Opens a run's task in the task view. */
  openTask?: (id: string) => void;
  /** A task's key and title, if the window knows the task. */
  taskOf?: (id: string) => { key: string; title: string } | undefined;
  /** Opens a web address, such as a pull request, in the browser. */
  openUrl?: (url: string) => void;
  onNotice: (text: string) => void;
  onError: (error: unknown) => void;
}

/** A new run to fill in, such as one for a task. */
export interface NewRunDraft {
  projectId: string;
  /** The task the run is for; the run links to it. */
  task?: { id: string; key: string; title: string; projectId: string };
  prompt: string;
  /**
   * A longer prompt that arrives later, such as one with the task's
   * description. It replaces `prompt` unless the user has changed it.
   */
  fullPrompt?: Promise<string | undefined>;
}

/** What the view opens on: a run, or the new run form filled in. */
export type RunsTarget = { run: string } | { start: NewRunDraft };

export interface RunsView {
  /** Shows the view: on `target` when given, else where the user left it. */
  show(target?: RunsTarget): Promise<void>;
  hide(): void;
  readonly visible: boolean;
  /** Shows the runs of another project, or of all. */
  setProject(): void;
  /** Projects changed: redraws the new run form's choices. */
  projectsChanged(): void;
  setConnected(connected: boolean): void;
  /** After a reconnect: loads what happened while away. */
  catchUp(): Promise<void>;
}

function option(text: string, value: string): HTMLOptionElement {
  return el('option', { textContent: text, value });
}

/** Most lines of one file's diff drawn; the rest is summed up. */
const MAX_DIFF_LINES = 3_000;
/** How long Discard waits for its second click. */
const DISCARD_ARM_MS = 5_000;

/** How near the bottom counts as following the run as it streams. */
const FOLLOW_SLACK_PX = 48;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> & { className?: string } = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const element = Object.assign(document.createElement(tag), props);
  element.append(...children);
  return element;
}

/**
 * Claude Code runs: a list of the project's runs beside the one chosen,
 * which streams its messages, tool calls and changed files as they happen.
 * The user replies, answers permission requests and stops a run from here,
 * and starts new runs in a project's folder.
 */
export function createRunsView({
  root,
  api,
  projects,
  selectedProject,
  editProjects,
  openTask,
  taskOf,
  openUrl,
  onNotice,
  onError,
}: RunsViewOptions): RunsView {
  const list = new RunList();
  let visible = false;
  let connected = false;
  /** The run shown, or undefined for the new run form. */
  // A stored id that is no longer valid would make main drop the watch list.
  let selected: string | undefined = RunId.safeParse(
    localStorage.getItem(RUN_KEY),
  ).success
    ? (localStorage.getItem(RUN_KEY) ?? undefined)
    : undefined;
  /**
   * Set when the host connection drops: events Claude Code wrote meanwhile
   * were never pushed, so pushed events wait for a catch-up until one ends.
   */
  let stale = false;
  let events = new RunEvents();
  /** Bumped by every list fetch, and by leaving the view. */
  let listSequence = 0;
  /** Bumped when the shown run changes; drops loads for another run. */
  let runSequence = 0;
  /** The `runSequence` of the catch-up in flight, if any. */
  let catching: number | undefined;
  /** Events were pushed while catching up: load once more for them. */
  let catchUpAgain = false;
  /** Replies typed but not sent, by run. */
  const drafts = new Map<string, string>();
  /** Tool calls on screen, so their results land under them. */
  let toolElements = new Map<string, HTMLDetailsElement>();
  /** The permission requests on screen, so a redraw skips unchanged ones. */
  let pendingKey = '';

  // ── Layout ────────────────────────────────────────────────────────────────

  const newButton = el('button', {
    type: 'button',
    className: 'runs-new',
    textContent: 'New run',
  });
  const listElement = el('div', { className: 'runs-groups' });
  const nav = el('nav', { className: 'runs-side' }, listElement);
  nav.setAttribute('aria-label', 'Runs');
  const pane = el('div', { className: 'runs-pane' });
  root.replaceChildren(
    el(
      'div',
      { className: 'runs-head' },
      el('h1', { textContent: 'Claude Code', tabIndex: -1 }),
      newButton,
    ),
    el('div', { className: 'runs-columns' }, nav, pane),
  );
  const heading = root.querySelector('h1')!;

  // The run's own parts, made once so streaming never replaces what the
  // user is typing in or pressing.
  const runTitle = el('h2', { className: 'run-title' });
  // Announced as it changes: working, needs your answer, done.
  const runStatus = el('span', { className: 'run-status' });
  runStatus.setAttribute('role', 'status');
  const runFolder = el('p', { className: 'run-folder' });
  // The task the run is for, opening it in the task view.
  const runTask = el('button', { type: 'button', className: 'run-task' });
  runTask.hidden = true;
  runTask.addEventListener('click', () => {
    const id = runTask.dataset['taskId'];
    if (id) openTask?.(id);
  });
  const stopButton = el('button', {
    type: 'button',
    className: 'run-stop',
    textContent: 'Stop',
  });
  const runError = el('p', { className: 'run-error' });
  runError.setAttribute('role', 'status');
  const timeline = el('ol', { className: 'run-timeline' });
  timeline.setAttribute('aria-label', 'What happened');
  const pendingElement = el('div', { className: 'run-pending' });

  const filesElement = el('section', { className: 'run-files' });
  filesElement.setAttribute('aria-label', 'Changed files');
  const replyInput = el('textarea', {
    className: 'run-reply-input',
    rows: 3,
    placeholder: 'Reply to Claude (Ctrl+Enter to send)',
  });
  replyInput.setAttribute('aria-label', 'Reply');
  const replyButton = el('button', {
    type: 'submit',
    className: 'run-reply-send',
    textContent: 'Send',
  });
  const replyForm = el(
    'form',
    { className: 'run-reply' },
    replyInput,
    replyButton,
  );
  // A queued run's two sides: its changes for review, and what happened.
  const changesTab = el('button', {
    type: 'button',
    className: 'run-tab',
    textContent: 'Changes',
  });
  const conversationTab = el('button', {
    type: 'button',
    className: 'run-tab',
    textContent: 'Conversation',
  });
  const tabs = el(
    'div',
    { className: 'run-tabs' },
    changesTab,
    conversationTab,
  );
  tabs.setAttribute('role', 'group');
  tabs.setAttribute('aria-label', 'Show');
  const reviewState = el('p', { className: 'run-review-state' });
  reviewState.setAttribute('role', 'status');
  const keepButton = el('button', {
    type: 'button',
    className: 'run-keep primary',
    textContent: 'Keep branch',
  });
  const pullButton = el('button', {
    type: 'button',
    textContent: 'Open pull request',
  });
  const discardButton = el('button', {
    type: 'button',
    className: 'run-discard danger',
    textContent: 'Discard',
  });
  const reviewActions = el(
    'div',
    { className: 'run-review-actions' },
    keepButton,
    pullButton,
    discardButton,
    el('span', {
      className: 'hint',
      textContent: 'Or send it back: tell Claude what to change below.',
    }),
  );
  const reviewBody = el('div', { className: 'run-review-body' });
  const reviewElement = el(
    'section',
    { className: 'run-review run-scroll' },
    reviewState,
    reviewActions,
    reviewBody,
  );
  reviewElement.setAttribute('aria-label', 'Changes');
  const scroller = el(
    'div',
    { className: 'run-scroll' },
    runError,
    timeline,
    pendingElement,
    filesElement,
  );
  const runElement = el(
    'article',
    { className: 'run' },
    el(
      'header',
      { className: 'run-head' },
      el('div', { className: 'run-head-text' }, runTitle, runFolder, runTask),
      runStatus,
      stopButton,
    ),
    tabs,
    reviewElement,
    scroller,
    replyForm,
  );

  // The new run form.
  const projectSelect = el('select', { className: 'new-run-project' });
  const folderSelect = el('select', { className: 'new-run-folder' });
  const modeSelect = el('select', { className: 'new-run-mode' });
  for (const mode of RunPermissionMode.options)
    modeSelect.append(option(PERMISSION_MODE_LABEL[mode], mode));
  modeSelect.value = 'acceptEdits';
  const promptInput = el('textarea', {
    className: 'new-run-prompt',
    rows: 6,
    placeholder: 'What should Claude Code do? (Ctrl+Enter to start)',
  });
  const startButton = el('button', {
    type: 'submit',
    className: 'new-run-start primary',
    textContent: 'Start',
  });
  const queueButton = el('button', {
    type: 'button',
    className: 'new-run-queue',
    textContent: 'Add to queue',
  });
  const limitSelect = el('select', { className: 'new-run-limit' });
  for (let n = 1; n <= MAX_RUN_QUEUE_LIMIT; n += 1)
    limitSelect.append(option(String(n), String(n)));
  limitSelect.disabled = true;
  const noFolders = el(
    'p',
    { className: 'hint new-run-none' },
    'Claude Code works in a folder linked to a project. ',
    el('button', {
      type: 'button',
      className: 'new-run-link',
      textContent: 'Link a folder',
      onclick: () => editProjects(),
    }),
  );
  const label = (text: string, control: HTMLElement) =>
    el('label', { className: 'new-run-field' }, el('span', {}, text), control);
  const folderField = label('Folder', folderSelect);
  /** The task a run started from the form will link to. */
  let formTask: NewRunDraft['task'];
  /** Bumped whenever the form is filled in or cleared. */
  let formSequence = 0;
  const formTaskText = el('span');
  const formTaskRemove = el('button', {
    type: 'button',
    className: 'new-run-task-remove',
    textContent: 'Don’t link',
  });
  const formTaskLine = el(
    'p',
    { className: 'new-run-task' },
    formTaskText,
    ' ',
    formTaskRemove,
  );
  formTaskLine.hidden = true;
  function setFormTask(task: NewRunDraft['task']): void {
    formTask = task;
    formTaskLine.hidden = !task;
    formTaskText.textContent = task
      ? `For task ${task.key}: ${task.title || 'Untitled'}`
      : '';
    formTaskRemove.setAttribute(
      'aria-label',
      task ? `Don’t link this run to ${task.key}` : 'Don’t link to a task',
    );
  }
  formTaskRemove.addEventListener('click', () => {
    setFormTask(undefined);
    promptInput.focus();
  });
  const newForm = el(
    'form',
    { className: 'new-run' },
    el('h2', { textContent: 'New run' }),
    el(
      'p',
      { className: 'hint' },
      'Runs use the Claude Code installed on this computer and your Claude subscription, never an API key. Sign in once with ',
      el('code', { textContent: 'claude auth login' }),
      ' in a terminal.',
    ),
    noFolders,
    formTaskLine,
    label('Project', projectSelect),
    folderField,
    label('Permissions', modeSelect),
    label('What to do', promptInput),
    el('div', { className: 'new-run-actions' }, queueButton, startButton),
    el(
      'p',
      { className: 'hint new-run-queue-hint' },
      'A queued run waits its turn, then works on a new Git branch in its own copy of the folder, so you can review its changes later. ',
      el(
        'label',
        { className: 'new-run-limit-field' },
        'Queued runs at a time ',
        limitSelect,
      ),
    ),
  );

  // ── The list ──────────────────────────────────────────────────────────────

  /** A redraw waits while a button is down, so the click lands. */
  let pressing = false;
  let renderLater = false;
  root.addEventListener('pointerdown', () => (pressing = true));
  const release = () => {
    if (!pressing) return;
    pressing = false;
    setTimeout(() => {
      if (renderLater) renderList();
    });
  };
  document.addEventListener('pointerup', release, true);
  document.addEventListener('pointercancel', release, true);

  function projectName(id: string | null): string {
    const project = projects().find((p) => p.id === id);
    return project ? project.name : '';
  }

  function renderList(): void {
    if (pressing) {
      renderLater = true;
      return;
    }
    renderLater = false;
    const focused = (document.activeElement as HTMLElement | null)?.dataset[
      'runId'
    ];
    const shown = list.shown(selectedProject());
    const all = selectedProject() === undefined;
    const item = (run: AgentRun) => {
      const badge = runBadge(run);
      const button = el(
        'button',
        { type: 'button', className: 'runs-item' },
        el('span', { className: 'runs-item-title', textContent: run.title }),
        el(
          'span',
          { className: 'runs-item-meta' },
          el('span', { className: badge.className, textContent: badge.text }),
          ` ${runTime(run.createdAt)}`,
          all && run.projectId ? ` · ${projectName(run.projectId)}` : '',
        ),
      );
      button.dataset['runId'] = run.id;
      button.setAttribute('aria-current', String(run.id === selected));
      button.addEventListener('click', () => select(run.id));
      return el('li', {}, button);
    };
    const review = shown.filter(toReview);
    // The queue in the order it runs: oldest first.
    const queued = shown.filter((run) => run.status === 'queued').reverse();
    const rest = shown.filter(
      (run) => run.status !== 'queued' && !toReview(run),
    );
    const grouped = review.length > 0 || queued.length > 0;
    const group = (name: string, runs: AgentRun[], empty?: string) => {
      const ul = el('ul', { className: 'runs-list' }, ...runs.map(item));
      if (runs.length === 0 && empty)
        ul.append(
          el('li', { className: 'hint runs-empty', textContent: empty }),
        );
      if (!grouped) {
        ul.setAttribute('aria-label', name);
        return [ul];
      }
      const heading = el('h2', {
        className: 'runs-group',
        textContent: `${name} (${runs.length})`,
      });
      return [heading, ul];
    };
    listElement.replaceChildren(
      ...(review.length > 0 ? group('To review', review) : []),
      ...(queued.length > 0 ? group('Queued', queued) : []),
      ...group('Runs', rest, grouped ? 'None.' : 'No runs yet.'),
    );
    if (focused)
      listElement
        .querySelector<HTMLElement>(`[data-run-id="${CSS.escape(focused)}"]`)
        ?.focus();
  }

  async function loadList(): Promise<void> {
    const sequence = ++listSequence;
    const projectId = selectedProject();
    const runs = await api.call(
      'runs.list',
      projectId === undefined ? {} : { projectId },
    );
    if (sequence !== listSequence || !visible) return;
    for (const run of runs) list.put(run);
    renderList();
  }

  // ── The run ───────────────────────────────────────────────────────────────

  function select(id: string | undefined): void {
    if (selected !== undefined) drafts.set(selected, replyInput.value);
    selected = id;
    if (id === undefined) localStorage.removeItem(RUN_KEY);
    else localStorage.setItem(RUN_KEY, id);
    renderList();
    openSelected();
  }

  /** Shows the chosen run, or the new run form, and loads it. */
  function openSelected(): void {
    runSequence += 1;
    events = new RunEvents();
    toolElements = new Map();
    pendingKey = '';
    timeline.replaceChildren();
    pendingElement.replaceChildren();
    filesElement.replaceChildren();
    reviewSequence += 1;
    reviewKey = '';
    reviewStateKey = '';
    reviewBody.replaceChildren();
    disarmDiscard();
    tab = undefined;
    api.watchRuns(visible && selected ? [selected] : []);
    if (selected === undefined) {
      renderForm();
      if (visible && connected) loadLimit();
      pane.replaceChildren(newForm);
      return;
    }
    replyInput.value = drafts.get(selected) ?? '';
    const run = list.get(selected);
    if (run) renderRun(run);
    else {
      runTitle.textContent = 'Loading…';
      runStatus.textContent = '';
    }
    pane.replaceChildren(runElement);
    const sequence = runSequence;
    void catchUp().catch((error: unknown) => {
      if (sequence === runSequence && !list.get(selected ?? ''))
        runTitle.textContent = 'This run could not be loaded.';
      onError(error);
    });
  }

  /** Loads events after the last one shown, a page at a time. */
  async function catchUp(): Promise<void> {
    if (!visible || selected === undefined) return;
    if (catching === runSequence) {
      catchUpAgain = true;
      return;
    }
    const sequence = runSequence;
    catching = sequence;
    const id = selected;
    try {
      for (;;) {
        catchUpAgain = false;
        const page = await api.call('runs.get', {
          id,
          after: events.last,
        });
        if (sequence !== runSequence) return;
        if (list.put(page.run)) renderList();
        add(page.events);
        if (events.takeFiles(page.files)) renderFiles();
        renderRun(list.get(id) ?? page.run);
        scrollToEnd();
        if (!page.more && !catchUpAgain) {
          if (connected) stale = false;
          return;
        }
      }
    } finally {
      if (catching === sequence) catching = undefined;
    }
  }

  function renderRun(run: AgentRun): void {
    runTitle.textContent = run.title;
    runFolder.textContent = run.branch
      ? `${run.folder} · branch ${run.branch}`
      : run.folder;
    runTask.hidden = !run.taskId || !openTask;
    if (run.taskId) {
      const task = taskOf?.(run.taskId);
      runTask.dataset['taskId'] = run.taskId;
      runTask.textContent = task
        ? `For task ${task.key}: ${task.title || 'Untitled'}`
        : 'Open its task';
    }
    const badge = runBadge(run);
    runStatus.textContent = badge.text;
    runStatus.className = `run-status ${badge.className}`;
    stopButton.hidden = !isRunLive(run.status) && run.status !== 'queued';
    stopButton.textContent =
      run.status === 'queued' ? 'Remove from queue' : 'Stop';
    runError.textContent = run.error ?? '';
    runError.hidden = !run.error;
    const settled = run.review === 'accepted' || run.review === 'discarded';
    replyForm.hidden = settled;
    replyInput.placeholder =
      run.status === 'queued'
        ? 'Add to what Claude is told when its turn comes (Ctrl+Enter to send)'
        : isRunLive(run.status)
          ? 'Message Claude while it works (Ctrl+Enter to send)'
          : toReview(run)
            ? 'Send it back: tell Claude what to change (Ctrl+Enter to send)'
            : run.status === 'interrupted'
              ? 'Reply to resume this run (Ctrl+Enter to send)'
              : 'Reply to continue (Ctrl+Enter to send)';
    renderPending(run);
    renderReview(run);
  }

  // ── Review ────────────────────────────────────────────────────────────────

  /** The side of a queued run shown; undefined until the user picks one. */
  let tab: 'changes' | 'conversation' | undefined;
  /** Bumped when the shown run or its review changes; drops older loads. */
  let reviewSequence = 0;
  /** What the shown changes were loaded for: run, review and last end. */
  let reviewKey = '';

  function showTab(next: 'changes' | 'conversation'): void {
    tab = next;
    const run = selected ? list.get(selected) : undefined;
    if (run) renderReview(run);
  }
  changesTab.addEventListener('click', () => showTab('changes'));
  conversationTab.addEventListener('click', () => showTab('conversation'));

  function renderReview(run: AgentRun): void {
    const hasChanges = run.branch !== null && run.review !== null;
    tabs.hidden = !hasChanges;
    // A run that waits for review, or was accepted, opens on its changes;
    // never switch the side under the user once they picked one.
    const side = hasChanges
      ? (tab ??
        (toReview(run) || run.review === 'accepted'
          ? 'changes'
          : 'conversation'))
      : 'conversation';
    changesTab.setAttribute('aria-pressed', String(side === 'changes'));
    conversationTab.setAttribute(
      'aria-pressed',
      String(side === 'conversation'),
    );
    reviewElement.hidden = side !== 'changes';
    scroller.hidden = side === 'changes';
    if (!hasChanges) return;

    reviewActions.hidden = !toReview(run);
    renderSettling();
    // Only when it changed: the pull request link may have the keyboard.
    const stateKey = `${run.id}|${run.review}|${run.status}|${run.pullRequestUrl}`;
    if (stateKey !== reviewStateKey) renderReviewState(run, stateKey);
    loadReview(run, side);
  }

  /** What the review's state line was drawn for. */
  let reviewStateKey = '';
  function renderReviewState(run: AgentRun, key: string): void {
    reviewStateKey = key;
    reviewState.replaceChildren();
    if (run.review === 'discarded') {
      reviewState.textContent = 'Discarded: its branch and changes are gone.';
    } else if (run.review === 'accepted') {
      if (run.pullRequestUrl) {
        const url = run.pullRequestUrl;
        const link = el('button', {
          type: 'button',
          className: 'run-pr-link',
          textContent: url,
        });
        link.addEventListener('click', () => openUrl?.(url));
        reviewState.append('Accepted. Pull request: ', link);
      } else {
        reviewState.textContent = `Accepted: its work is on the branch ${run.branch}.`;
      }
    } else if (run.status === 'queued' || isRunLive(run.status)) {
      reviewState.textContent =
        'Sent back. Its changes show here once it stops.';
    } else {
      reviewState.textContent = `Waiting for your review, on the branch ${run.branch}.`;
    }
  }

  function loadReview(run: AgentRun, side: 'changes' | 'conversation'): void {
    if (side !== 'changes') return;
    const reviewable =
      run.review !== 'discarded' &&
      run.status !== 'queued' &&
      !isRunLive(run.status);
    const key = reviewable ? `${run.id}|${run.review}|${run.endedAt}` : '';
    if (key === reviewKey) return;
    reviewKey = key;
    const sequence = ++reviewSequence;
    if (!reviewable) {
      reviewBody.replaceChildren();
      return;
    }
    reviewBody.replaceChildren(
      el('p', { className: 'hint', textContent: 'Loading changes…' }),
    );
    api.call('runs.review', { id: run.id }).then(
      (details) => {
        if (sequence !== reviewSequence || !visible) return;
        renderDetails(details);
      },
      (error: unknown) => {
        if (sequence !== reviewSequence || !visible) return;
        // Loaded again when the run changes or is opened again.
        reviewKey = '';
        reviewBody.replaceChildren(
          el('p', {
            className: 'run-error',
            textContent: `The changes could not be loaded: ${error instanceof Error ? error.message : String(error)}`,
          }),
        );
      },
    );
  }

  function renderDetails(details: RunReviewDetails): void {
    const parts: Node[] = [];
    if (details.summary)
      parts.push(
        el('h3', { textContent: 'Summary' }),
        el('p', { className: 'run-summary', textContent: details.summary }),
      );
    if (details.tests)
      parts.push(
        el('h3', {
          textContent: details.tests.isError ? 'Tests failed' : 'Tests',
        }),
        el(
          'details',
          { className: 'run-tool', open: details.tests.isError },
          el(
            'summary',
            {},
            el('span', { className: 'run-tool-name', textContent: 'Bash' }),
            ` ${details.tests.command}`,
          ),
          el('pre', {
            className: details.tests.isError
              ? 'run-output run-output-error'
              : 'run-output',
            textContent: details.tests.output || '(no output)',
          }),
        ),
      );
    const added = details.files.reduce((n, f) => n + (f.added ?? 0), 0);
    const removed = details.files.reduce((n, f) => n + (f.removed ?? 0), 0);
    parts.push(
      el('h3', {
        textContent:
          details.files.length === 0
            ? 'No changed files'
            : `Changed files (${details.files.length}): +${added} −${removed}`,
      }),
    );
    const stats = new Map(details.files.map((file) => [file.path, file]));
    for (const part of splitDiff(details.diff)) {
      const stat = stats.get(part.path);
      const counts =
        stat && stat.added !== null
          ? ` +${stat.added} −${stat.removed ?? 0}`
          : '';
      const lines = part.lines.slice(0, MAX_DIFF_LINES);
      const code = el(
        'pre',
        { className: 'run-diff' },
        ...lines.map((line) =>
          el('span', {
            className: `diff-${line.kind}`,
            textContent: line.text || ' ',
          }),
        ),
      );
      if (part.lines.length > lines.length)
        code.append(
          el('span', {
            className: 'diff-meta',
            textContent: `… ${part.lines.length - lines.length} more lines`,
          }),
        );
      parts.push(
        el(
          'details',
          { className: 'run-diff-file', open: details.files.length <= 20 },
          el(
            'summary',
            {},
            el('code', { textContent: part.path }),
            el('span', { className: 'run-file-change', textContent: counts }),
          ),
          code,
        ),
      );
    }
    if (details.truncated)
      parts.push(
        el('p', {
          className: 'hint',
          textContent:
            'The diff is too long to show in full. Open the branch to see the rest.',
        }),
      );
    reviewBody.replaceChildren(...parts);
  }

  /** The run being accepted or discarded, if any. */
  let settling: string | undefined;
  let discardArmed: ReturnType<typeof setTimeout> | undefined;

  function disarmDiscard(): void {
    if (discardArmed !== undefined) clearTimeout(discardArmed);
    discardArmed = undefined;
    discardButton.textContent = 'Discard';
  }

  function renderSettling(): void {
    const busy = settling !== undefined || !connected;
    keepButton.disabled = busy;
    pullButton.disabled = busy;
    discardButton.disabled = busy;
  }

  async function conclude(how: 'keep' | 'pull' | 'discard'): Promise<void> {
    const id = selected;
    if (!id || settling !== undefined || !connected) return;
    settling = id;
    renderSettling();
    try {
      const run =
        how === 'discard'
          ? await api.call('runs.discard', { id })
          : await api.call('runs.accept', { id, pullRequest: how === 'pull' });
      if (list.put(run)) renderList();
      if (selected === id) renderRun(list.get(id) ?? run);
      onNotice(
        how === 'discard'
          ? 'Discarded the run’s branch.'
          : how === 'pull'
            ? 'Opened a pull request.'
            : `Kept the branch ${run.branch ?? ''}.`,
      );
    } finally {
      settling = undefined;
      renderSettling();
    }
  }

  keepButton.addEventListener('click', () => {
    void conclude('keep').catch(onError);
  });
  pullButton.addEventListener('click', () => {
    void conclude('pull').catch(onError);
  });
  discardButton.addEventListener('click', () => {
    // Throwing work away takes a second click.
    if (discardArmed === undefined) {
      discardButton.textContent = 'Click again to discard';
      discardArmed = setTimeout(disarmDiscard, DISCARD_ARM_MS);
      return;
    }
    disarmDiscard();
    void conclude('discard').catch(onError);
  });

  function renderPending(run: AgentRun): void {
    const key = run.pending.map((p) => p.requestId).join(',');
    if (key === pendingKey) return;
    // Keep the keyboard on the requests if it was there.
    const hadFocus = pendingElement.contains(document.activeElement);
    pendingKey = key;
    pendingElement.replaceChildren(
      ...run.pending.map((request) => {
        const allow = el('button', {
          type: 'button',
          className: 'run-allow primary',
          textContent: 'Allow',
        });
        const deny = el('button', {
          type: 'button',
          textContent: 'Deny',
        });
        const answer = (yes: boolean) => {
          allow.disabled = true;
          deny.disabled = true;
          api
            .call('runs.answer', {
              id: run.id,
              requestId: request.requestId,
              allow: yes,
            })
            .then(({ answered }) => {
              if (!answered) onNotice('That request was already answered.');
            })
            .catch((error: unknown) => {
              allow.disabled = false;
              deny.disabled = false;
              onError(error);
            });
        };
        allow.addEventListener('click', () => answer(true));
        deny.addEventListener('click', () => answer(false));
        const summary = toolSummary(request.tool, request.input);
        return el(
          'section',
          { className: 'run-request' },
          el('h3', {
            tabIndex: -1,
            textContent: `Claude wants to use ${request.tool}${summary ? `: ${summary}` : ''}`,
          }),
          el('pre', { textContent: prettyInput(request.input) }),
          el('div', { className: 'run-request-actions' }, allow, deny),
        );
      }),
    );
    // Never take the keyboard from elsewhere, such as a reply being typed.
    // When it was on an answered request, move it to the next request's
    // heading, never to Allow: a second Enter must not approve a command
    // nobody has read.
    if (hadFocus)
      (
        pendingElement.querySelector<HTMLElement>('.run-request h3') ??
        replyInput
      ).focus();
    scrollToEnd();
  }

  function followsEnd(): boolean {
    return (
      scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <
      FOLLOW_SLACK_PX
    );
  }

  let stick = true;
  function scrollToEnd(): void {
    if (stick) scroller.scrollTop = scroller.scrollHeight;
  }
  scroller.addEventListener('scroll', () => (stick = followsEnd()));

  function add(incoming: readonly RunEvent[]): void {
    const follow = stick;
    for (const event of events.take(incoming)) appendEvent(event);
    if (follow) scrollToEnd();
  }

  /**
   * Events the host pushed. While a load is on its way they may be newer
   * than what it brings, and taking them first would skip the ones between:
   * the load asks once more instead.
   */
  function pushed(incoming: readonly RunEvent[]): void {
    if (catching === runSequence) {
      catchUpAgain = true;
      return;
    }
    if (stale) {
      void catchUp().catch(onError);
      return;
    }
    add(incoming);
  }

  function appendEvent(event: RunEvent): void {
    switch (event.kind) {
      case 'user':
        timeline.append(
          el(
            'li',
            { className: 'run-event run-user' },
            el('span', { className: 'run-who', textContent: 'You' }),
            el('p', { textContent: event.text }),
          ),
        );
        return;
      case 'text':
        timeline.append(
          el(
            'li',
            { className: 'run-event run-text' },
            el('span', { className: 'run-who', textContent: 'Claude' }),
            el('p', { textContent: event.text }),
          ),
        );
        return;
      case 'tool': {
        const summary = toolSummary(event.name, event.input);
        const details = el(
          'details',
          { className: 'run-tool' },
          el(
            'summary',
            {},
            el('span', { className: 'run-tool-name', textContent: event.name }),
            summary ? ` ${summary}` : '',
          ),
          el('pre', { textContent: prettyInput(event.input) }),
        );
        toolElements.set(event.toolUseId, details);
        timeline.append(el('li', { className: 'run-event' }, details));
        return;
      }
      case 'toolResult': {
        const output = el('pre', {
          className: event.isError
            ? 'run-output run-output-error'
            : 'run-output',
          textContent: event.text || '(no output)',
        });
        const details = toolElements.get(event.toolUseId);
        if (details) {
          details.append(output);
          if (event.isError) details.classList.add('run-tool-failed');
        } else {
          timeline.append(el('li', { className: 'run-event' }, output));
        }
        return;
      }
      case 'permission': {
        const words = {
          asked: `Asked to use ${event.tool}.`,
          allowed: `${event.tool} allowed.`,
          denied: `${event.tool} denied.`,
        }[event.answer];
        timeline.append(
          el('li', { className: 'run-event run-note', textContent: words }),
        );
        return;
      }
      case 'note':
        timeline.append(
          el('li', {
            className: 'run-event run-note',
            textContent: event.text,
          }),
        );
        return;
      case 'result':
        timeline.append(
          el(
            'li',
            {
              className: event.isError
                ? 'run-event run-result run-result-error'
                : 'run-event run-result',
            },
            el('span', {
              className: 'run-who',
              textContent: event.isError ? 'Stopped on an error' : 'Finished',
            }),
            event.text ? el('p', { textContent: event.text }) : '',
          ),
        );
        return;
    }
  }

  function renderFiles(): void {
    const files = events.files;
    filesElement.replaceChildren(
      ...(files.length === 0
        ? []
        : [
            el('h3', { textContent: `Changed files (${files.length})` }),
            el(
              'ul',
              {},
              ...files.map((file) =>
                el(
                  'li',
                  {},
                  el('code', { textContent: file.path }),
                  el('span', {
                    className: 'run-file-change',
                    textContent:
                      file.change === 'written' ? ' written' : ' edited',
                  }),
                ),
              ),
            ),
          ]),
    );
  }

  // ── Actions ───────────────────────────────────────────────────────────────

  let replying = false;
  async function sendReply(): Promise<void> {
    const id = selected;
    const text = replyInput.value.trim();
    if (!id || !text || replying || !connected) return;
    replying = true;
    replyButton.disabled = true;
    try {
      const run = await api.call('runs.reply', { id, text });
      // Clear only what was sent; the user may have typed on.
      if (selected === id && replyInput.value.trim() === text)
        replyInput.value = '';
      drafts.delete(id);
      if (list.put(run)) renderList();
      if (selected === id) renderRun(list.get(id) ?? run);
    } finally {
      replying = false;
      replyButton.disabled = !connected;
    }
  }

  replyForm.addEventListener('submit', (event) => {
    event.preventDefault();
    void sendReply().catch(onError);
  });
  replyInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      void sendReply().catch(onError);
    }
  });

  stopButton.addEventListener('click', () => {
    const id = selected;
    if (!id) return;
    stopButton.disabled = true;
    api
      .call('runs.stop', { id })
      .then((run) => {
        if (list.put(run)) renderList();
        if (selected === id) renderRun(list.get(id) ?? run);
      })
      .catch(onError)
      .finally(() => (stopButton.disabled = !connected));
  });

  newButton.addEventListener('click', () => {
    if (selected === undefined && formTask) {
      // Already in the form: start over without the task.
      formSequence += 1;
      setFormTask(undefined);
      promptInput.value = '';
    }
    select(undefined);
    promptInput.focus();
  });

  /** Fills in the new run form; the view is visible or about to be. */
  function fillForm(draft: NewRunDraft): void {
    const sequence = ++formSequence;
    setFormTask(draft.task);
    // An empty draft (from a project's home) keeps what the user typed.
    if (draft.prompt) promptInput.value = draft.prompt;
    // Start from the draft's project, whatever was picked before.
    projectSelect.value = '';
    renderForm();
    if (runnable().some((p) => p.id === draft.projectId)) {
      projectSelect.value = draft.projectId;
      renderFolders();
    }
    void draft.fullPrompt?.then(
      (full) => {
        // Only over what the view put there: never over the user's typing.
        if (
          full !== undefined &&
          sequence === formSequence &&
          promptInput.value === draft.prompt
        )
          promptInput.value = full;
      },
      () => {},
    );
  }

  /** Projects that link a folder: only those can run Claude Code. */
  const runnable = () => projects().filter((p) => p.folders.length > 0);

  function renderForm(): void {
    const choices = runnable();
    // Keep the user's choice through redraws; start from the sidebar's.
    const wanted =
      projectSelect.value || selectedProject() || choices[0]?.id || '';
    projectSelect.replaceChildren(
      ...choices.map((p) =>
        option(p.icon ? `${p.icon} ${p.name}` : p.name, p.id),
      ),
    );
    projectSelect.value = choices.some((p) => p.id === wanted)
      ? wanted
      : (choices[0]?.id ?? '');
    renderFolders();
    noFolders.hidden = choices.length > 0;
    startButton.disabled = !connected || choices.length === 0;
    queueButton.disabled = startButton.disabled;
  }

  function renderFolders(): void {
    const project = projects().find((p) => p.id === projectSelect.value);
    const folders = project?.folders ?? [];
    const wanted = folderSelect.value;
    folderSelect.replaceChildren(
      ...folders.map((folder) => option(folder.path, folder.path)),
    );
    if (folders.some((folder) => folder.path === wanted))
      folderSelect.value = wanted;
    folderField.hidden = folders.length < 2;
  }

  projectSelect.addEventListener('change', () => {
    renderFolders();
    // A run in another project would not show with the task.
    if (formTask && formTask.projectId !== projectSelect.value)
      setFormTask(undefined);
  });
  /** Projects changed while the user was in the form: redraw on leaving. */
  let formLater = false;
  newForm.addEventListener('focusout', (event) => {
    if (!formLater || newForm.contains(event.relatedTarget as Node | null))
      return;
    formLater = false;
    if (selected === undefined) renderForm();
  });

  let starting = false;
  async function startRun(queue = false): Promise<void> {
    const prompt = promptInput.value.trim();
    const projectId = projectSelect.value;
    const task = formTask;
    if (!prompt || !projectId || starting || !connected) return;
    // A description arriving now must not refill the form being sent.
    formSequence += 1;
    starting = true;
    startButton.disabled = true;
    queueButton.disabled = true;
    try {
      const run = await api.call('runs.start', {
        projectId,
        prompt,
        permissionMode: RunPermissionMode.parse(modeSelect.value),
        ...(folderField.hidden ? {} : { folder: folderSelect.value }),
        ...(task ? { taskId: task.id } : {}),
        ...(queue ? { queue: true } : {}),
      });
      // Clear only what was sent; the user may have changed it meanwhile.
      if (promptInput.value.trim() === prompt) {
        promptInput.value = '';
        if (formTask === task) setFormTask(undefined);
      }
      list.put(run);
      if (queue) {
        // Stay on the form: the next task can go in the queue right away.
        renderList();
        onNotice('Added to the queue.');
      } else if (visible && selected === undefined) {
        select(run.id);
        replyInput.focus();
      } else {
        renderList();
      }
    } finally {
      starting = false;
      startButton.disabled = !connected || runnable().length === 0;
      queueButton.disabled = startButton.disabled;
    }
  }

  queueButton.addEventListener('click', () => {
    void startRun(true).catch(onError);
  });

  /** Bumped by every load or change of the queue limit. */
  let limitSequence = 0;
  function loadLimit(): void {
    const sequence = ++limitSequence;
    api.call('runs.queueLimit', {}).then(
      ({ limit }) => {
        if (sequence !== limitSequence) return;
        // Not under the user's hand while they pick one.
        if (document.activeElement !== limitSelect)
          limitSelect.value = String(limit);
        limitSelect.disabled = !connected;
      },
      (error: unknown) => {
        if (sequence === limitSequence) onError(error);
      },
    );
  }
  limitSelect.addEventListener('change', () => {
    const limit = Number(limitSelect.value);
    const sequence = ++limitSequence;
    api.call('runs.setQueueLimit', { limit }).then(
      (result) => {
        if (
          sequence === limitSequence &&
          document.activeElement !== limitSelect
        )
          limitSelect.value = String(result.limit);
      },
      (error: unknown) => {
        onError(error);
        if (sequence === limitSequence) loadLimit();
      },
    );
  });

  newForm.addEventListener('submit', (event) => {
    event.preventDefault();
    void startRun().catch(onError);
  });
  promptInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      void startRun().catch(onError);
    }
  });

  // ── Host events ───────────────────────────────────────────────────────────

  api.onHostEvent((event) => {
    if (!visible) return;
    if (event.event === 'runs.changed') {
      const { run } = event.data;
      if (!list.put(run)) return;
      renderList();
      if (run.id === selected) renderRun(list.get(run.id) ?? run);
      return;
    }
    if (event.event === 'run.events') {
      if (event.data.runId !== selected) return;
      pushed(event.data.events);
      if (events.takeFiles(event.data.files)) {
        renderFiles();
        scrollToEnd();
      }
    }
  });

  return {
    async show(target) {
      if (visible && !target) return;
      if (target && 'start' in target) {
        if (selected !== undefined) drafts.set(selected, replyInput.value);
        selected = undefined;
        localStorage.removeItem(RUN_KEY);
        fillForm(target.start);
      } else if (target && RunId.safeParse(target.run).success) {
        if (selected !== undefined) drafts.set(selected, replyInput.value);
        selected = target.run;
        localStorage.setItem(RUN_KEY, target.run);
      }
      if (visible) {
        renderList();
        openSelected();
      } else {
        visible = true;
        root.hidden = false;
        stick = true;
        openSelected();
      }
      if (target && 'start' in target) promptInput.focus();
      else heading.focus();
      await loadList();
    },
    hide() {
      if (!visible) return;
      visible = false;
      root.hidden = true;
      listSequence += 1;
      runSequence += 1;
      reviewSequence += 1;
      reviewKey = '';
      limitSequence += 1;
      disarmDiscard();
      if (selected !== undefined) drafts.set(selected, replyInput.value);
      api.watchRuns([]);
    },
    get visible() {
      return visible;
    },
    setProject() {
      if (!visible) return;
      renderList();
      if (selected === undefined) renderForm();
      void loadList().catch(onError);
    },
    projectsChanged() {
      if (!visible) return;
      renderList();
      // Not under the user: a choice they are making waits until they leave.
      if (selected === undefined && !newForm.contains(document.activeElement))
        renderForm();
      else formLater = true;
    },
    setConnected(next) {
      if (!next) stale = true;
      connected = next;
      replyButton.disabled = !next;
      startButton.disabled = !next || runnable().length === 0;
      queueButton.disabled = startButton.disabled;
      limitSelect.disabled = true;
      // Never offer a limit that was not loaded from the host.
      if (next && visible && selected === undefined) loadLimit();
      stopButton.disabled = !next;
      newButton.disabled = !next;
      renderSettling();
    },
    async catchUp() {
      if (!visible) return;
      await Promise.all([loadList(), catchUp()]);
    },
  };
}
