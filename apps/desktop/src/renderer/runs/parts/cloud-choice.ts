import {
  cloudAllowed,
  hasCloud,
  RunWhere,
  type CloudHarness,
  type CloudReadiness,
  type Project,
  type RunHarness,
} from '@ariadne/contracts';
import { button, el } from '../../dom.ts';
import { errorText } from '../../error-text.ts';
import { modalDialog, setOthersInert } from '../../modal.ts';
import { createPicker } from '../../picker/picker.ts';
import { CLOUD_AGENTS, cloudHint } from '../state/cloud-text.ts';
import type { RunsContext } from './context.ts';
import { field } from './project-choice.ts';
import { latestAnswer } from '../../latest-answer.ts';

export interface CloudChoice {
  /** The Where field and its hint. */
  readonly element: HTMLElement;
  /** The asking dialog, kept beside the form. */
  readonly dialog: HTMLElement;
  /** Where the run works: `cloud` only when it is offered and picked. */
  readonly where: RunWhere;
  /**
   * Asks the folder again whether it can go to the cloud, for this agent,
   * project and folder. The choice shows for Claude Code and Codex only.
   */
  update(harness: RunHarness, projectId: string, folder?: string): void;
  /**
   * Whether the project may send this run to the cloud: asks once per
   * agent's company, the first time, with what leaves the computer, and
   * keeps a yes on the project. False when the user said no.
   */
  allowed(projectId: string): Promise<boolean>;
  onChange(listener: () => void): void;
  /** Drops answers on their way and closes the dialog. */
  cancel(): void;
}

type CloudContext = Pick<RunsContext, 'api' | 'onError' | 'connected'>;

/** Where: this computer, or the cloud for a GitHub repository. */
export function createCloudChoice(context: CloudContext): CloudChoice {
  const select = createPicker({
    className: 'field new-run-where',
    choices: [
      { value: 'computer', text: 'This computer' },
      { value: 'cloud', text: 'The cloud' },
    ],
    value: 'computer',
  });
  const whereField = field('Where', select);
  const hint = el('p', { className: 'hint new-run-where-hint' });
  const pushButton = button('Push first', () => void push(), {
    className: 'new-run-link',
  });
  const element = el(
    'div',
    { className: 'new-run-where-field' },
    whereField,
    hint,
  );
  const ask = createLeaveDialog();
  const listeners = new Set<() => void>();
  /** Only the latest answer shows. */
  const answers = latestAnswer();
  let readiness: CloudReadiness | undefined;
  let asked: { projectId: string; folder?: string | undefined } | undefined;
  let offered = false;
  /** The agent asked about last, whose cloud the hint and notice name. */
  let harness: CloudHarness = 'claude';

  const where = (): RunWhere =>
    offered && readiness?.state === 'ready'
      ? RunWhere.parse(select.value || 'computer')
      : 'computer';

  function show(): void {
    whereField.hidden = !offered || readiness?.state !== 'ready';
    const { text, push } = offered
      ? cloudHint(readiness, where(), harness)
      : { text: '', push: false };
    hint.hidden = text === '';
    hint.replaceChildren(text, ...(push ? [' ', pushButton] : []));
    for (const listener of listeners) listener();
  }

  /**
   * Asks again. The last answer stays while the same folder is asked about,
   * so a refresh never hides a choice the user made or starts the run here.
   */
  function load(changed: boolean): void {
    const mine = answers.ask();
    if (changed) readiness = undefined;
    show();
    if (!offered || !asked || !context.connected) return;
    context.api
      .call('runs.cloudReadiness', asked)
      .then((answer) => {
        if (mine.stale()) return;
        readiness = answer;
        show();
      })
      .catch((error: unknown) => {
        if (mine.stale()) return;
        readiness = { state: 'unavailable', reason: errorText(error) };
        show();
      });
  }

  async function push(): Promise<void> {
    if (!asked || pushButton.disabled) return;
    const mine = answers.ask();
    pushButton.disabled = true;
    pushButton.textContent = 'Pushing…';
    try {
      const answer = await context.api.call('runs.pushForCloud', asked);
      if (!mine.stale()) readiness = answer;
    } catch (error) {
      context.onError(error);
    } finally {
      pushButton.disabled = false;
      pushButton.textContent = 'Push first';
      if (!mine.stale()) show();
    }
  }

  select.addEventListener('change', show);

  return {
    element,
    dialog: ask.element,
    get where() {
      return where();
    },
    update(agent, projectId, folder) {
      offered = hasCloud(agent) && projectId !== '';
      if (hasCloud(agent)) harness = agent;
      const changed = asked?.projectId !== projectId || asked.folder !== folder;
      asked = { projectId, ...(folder === undefined ? {} : { folder }) };
      load(changed);
    },
    async allowed(projectId) {
      // Asked of the host: a window never hears of its own changes, so its
      // list may predate a yes given here or a change in Settings.
      const project = (await context.api.call('projects.list')).find(
        (p) => p.id === projectId,
      );
      if (!project) return false;
      // Each company is agreed to on its own: a yes to Anthropic is no yes
      // to OpenAI. The agent is the one asked about when Start was pressed.
      const agent = harness;
      if (cloudAllowed(project, agent)) return true;
      if (!(await ask.open(project, agent))) return false;
      await context.api.call('projects.update', {
        id: projectId,
        ...(agent === 'codex' ? { codexCloudRuns: true } : { cloudRuns: true }),
      });
      return true;
    },
    onChange(listener) {
      listeners.add(listener);
    },
    cancel() {
      answers.drop();
      ask.close(false);
    },
  };
}

/**
 * Asks once per project, before its first cloud run, whether to send its
 * work to the agent's company (Anthropic, OpenAI), saying what goes and
 * what stays. Yes is stored on the project, where Settings › Projects can
 * change it.
 */
function createLeaveDialog() {
  const title = el('h2', {
    className: 'dialog-title',
    id: 'cloud-leave-title',
    textContent: 'Send runs to the cloud?',
  });
  const name = el('strong');
  const place = el('span');
  const company = el('span');
  let settle: ((yes: boolean) => void) | undefined;
  let opener: Element | null = null;
  const yes = button('Send to the cloud', () => close(true), {
    className: 'primary',
  });
  const element = modalDialog(
    title.id,
    title,
    el(
      'p',
      {},
      'A cloud run works in ',
      place,
      ', so it keeps going with this computer off. For ',
      name,
      ', these go to ',
      company,
      ' and are kept there:',
    ),
    el(
      'ul',
      { className: 'cloud-leave-list' },
      el('li', { textContent: 'the prompt you write,' }),
      el('li', {
        textContent:
          'the project’s repository on GitHub, at the branch you are on,',
      }),
      el('li', { textContent: 'the run’s conversation and its changes.' }),
    ),
    el('p', {
      textContent:
        'Your pages, tasks, mail and the rest of the workspace stay on this computer. You can change this later in the project’s settings, under Cloud runs.',
    }),
    el(
      'div',
      { className: 'dialog-actions' },
      button('Not now', () => close(false)),
      yes,
    ),
  );

  function close(answer: boolean): void {
    const done = settle;
    settle = undefined;
    if (!done) return;
    element.hidden = true;
    setOthersInert(element, false);
    if (opener instanceof HTMLElement) opener.focus();
    done(answer);
  }

  element.addEventListener('click', (event) => {
    if (event.target === element) close(false);
  });
  element.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    close(false);
  });

  return {
    element,
    open(project: Project, harness: CloudHarness): Promise<boolean> {
      close(false);
      name.textContent = project.name;
      place.textContent = CLOUD_AGENTS[harness].place;
      company.textContent = CLOUD_AGENTS[harness].company;
      opener = document.activeElement;
      element.hidden = false;
      setOthersInert(element, true);
      yes.focus();
      return new Promise<boolean>((resolve) => {
        settle = resolve;
      });
    },
    close,
  };
}
