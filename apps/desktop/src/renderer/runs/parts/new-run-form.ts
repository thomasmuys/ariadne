import {
  RUN_HARNESSES,
  RunPermissionMode,
  type AgentRun,
  type RpcInput,
  type RunWhere,
} from '@ariadne/contracts';
import { PERMISSION_MODE_LABEL } from '../state/run-text.ts';
import type { RunsContext } from './context.ts';
import { el } from '../../dom.ts';
import { labelled } from '../../picker/choices.ts';
import { createPicker } from '../../picker/picker.ts';
import { createAgentChoice } from './agent-choice.ts';
import { createAlsoChoice } from './also-choice.ts';
import { createCloudChoice } from './cloud-choice.ts';
import { createFormTask, type TaskLink } from './form-task.ts';
import { createProjectChoice, field } from './project-choice.ts';
import { createPromptTools } from './prompt-tools.ts';
import { latestAnswer } from '../../latest-answer.ts';

/** A new run to fill in, such as one for a task. */
export interface NewRunDraft {
  projectId: string;
  /** The task the run is for; the run links to it. */
  task?: TaskLink;
  prompt: string;
  /**
   * A longer prompt that arrives later, such as one with the task's
   * description. It replaces `prompt` unless the user has changed it.
   */
  fullPrompt?: Promise<string | undefined>;
}

export interface NewRunForm {
  readonly element: HTMLElement;
  /** Fills the form in; the view is visible or about to be. */
  fill(draft: NewRunDraft): void;
  /** Redraws the project and folder choices. */
  render(): void;
  /** New run pressed: a form filled in for a task starts over empty. */
  startOver(): void;
  focus(): void;
  /** Redraws the choices, once the user has left the form. */
  projectsChanged(): void;
  /** Loads the chosen agent's models. */
  load(): void;
  setConnected(): void;
  /** The view is left: drops answers on their way. */
  cancel(): void;
}

interface NewRunFormOptions {
  context: RunsContext;
  /** Opens the projects list, to link a folder. */
  editProjects: () => void;
  /** Opens a section of Settings, such as `agents` for the queue's limit. */
  openSettings: (target: string) => void;
  /** A run started from the form; `queued` when it went to the queue. */
  started(run: AgentRun, queued: boolean): void;
}

/** The form that starts a run, or adds one to the queue. */
export function createNewRunForm({
  context,
  editProjects,
  openSettings,
  started,
}: NewRunFormOptions): NewRunForm {
  const parts = layout(context, { editProjects, openSettings });
  const { element, choice, promptInput } = parts;
  const { startButton, queueButton, task, agent, also, cloud } = parts;
  /** Dropped whenever the form is filled in or cleared. */
  const fills = latestAnswer();
  /** Projects changed while the user was in the form: redraw on leaving. */
  let renderLater = false;
  let starting = false;

  function render(): void {
    choice.render();
    agent.rename();
    parts.askCloud();
    renderState();
  }

  function renderState(): void {
    parts.noFolders.hidden = choice.any;
    renderButtons();
  }

  function renderButtons(): void {
    startButton.disabled = !context.connected || !choice.any;
    queueButton.disabled = startButton.disabled;
    showPairButtons(parts);
    showCloudFields(parts);
    parts.prompts.render();
  }
  also.onChange(renderButtons);
  cloud.onChange(renderButtons);
  element.addEventListener('focusout', (event) => {
    if (!renderLater || element.contains(event.relatedTarget as Node | null))
      return;
    renderLater = false;
    if (context.selected === undefined) render();
  });

  async function start(asked: boolean): Promise<void> {
    const prompt = promptInput.value.trim();
    const { projectId } = choice;
    const [forTask, where] = [task.value, cloud.where];
    // Ctrl+Enter with a second agent queues both: they never start at once.
    const queue = where === 'computer' && (asked || also.agent !== undefined);
    if (!prompt || !projectId || starting || !context.connected) return;
    starting = true;
    startButton.disabled = true;
    queueButton.disabled = true;
    try {
      if (where === 'cloud' && !(await cloud.allowed(projectId))) return;
      // A description arriving now must not refill the form being sent.
      fills.drop();
      const run = await context.api.call(
        'runs.start',
        startParams(parts, { projectId, prompt, queue, where }),
      );
      // Clear only what was sent; the user may have changed it meanwhile.
      if (promptInput.value.trim() === prompt) {
        promptInput.value = '';
        if (task.value === forTask) task.set(undefined);
      }
      started(run, queue);
    } finally {
      starting = false;
      renderButtons();
    }
  }

  onSubmit(parts, (queue) => void start(queue).catch(context.onError));
  task.onRemove(() => promptInput.focus());

  return {
    element,
    fill(draft) {
      const mine = fills.ask();
      task.set(draft.task);
      // An empty draft (from a project's home) keeps what the user typed.
      if (draft.prompt) promptInput.value = draft.prompt;
      choice.pick(draft.projectId);
      agent.rename();
      parts.askCloud();
      renderState();
      void draft.fullPrompt?.then(
        (full) => {
          // Only over what the view put there: never over the user's typing.
          if (
            full !== undefined &&
            !mine.stale() &&
            promptInput.value === draft.prompt
          )
            promptInput.value = full;
        },
        () => {},
      );
    },
    render,
    startOver() {
      if (context.selected !== undefined || !task.value) return;
      fills.drop();
      task.set(undefined);
      promptInput.value = '';
    },
    focus() {
      promptInput.focus();
    },
    projectsChanged() {
      // Not under the user: a choice they are making waits until they leave.
      if (
        context.selected === undefined &&
        !element.contains(document.activeElement)
      )
        render();
      else renderLater = true;
    },
    load() {
      agent.load();
      also.load();
      parts.askCloud();
    },
    setConnected() {
      renderButtons();
    },
    cancel() {
      agent.cancel();
      also.cancel();
      cloud.cancel();
    },
  };
}

/** What `runs.start` gets from the form. */
function startParams(
  { choice, task, agent, also, modeSelect }: ReturnType<typeof layout>,
  {
    projectId,
    prompt,
    queue,
    where,
  }: { projectId: string; prompt: string; queue: boolean; where: RunWhere },
): RpcInput<'runs.start'> {
  const { folder } = choice;
  if (where === 'cloud')
    return {
      projectId,
      prompt,
      harness: agent.harness,
      where,
      ...(folder === undefined ? {} : { folder }),
      ...(task.value ? { taskId: task.value.id } : {}),
    };
  const second = also.agent;
  return {
    projectId,
    prompt,
    harness: agent.harness,
    ...(agent.model === undefined ? {} : { model: agent.model }),
    permissionMode: RunPermissionMode.parse(modeSelect.value),
    ...(folder === undefined ? {} : { folder }),
    ...(task.value ? { taskId: task.value.id } : {}),
    ...(queue ? { queue: true } : {}),
    ...(second ? { alsoRun: second } : {}),
  };
}

/** Two agents only go through the queue, each on a branch of its own. */
function showPairButtons({
  also,
  startButton,
  queueButton,
}: Pick<ReturnType<typeof layout>, 'also' | 'startButton' | 'queueButton'>) {
  const paired = also.agent !== undefined;
  startButton.hidden = paired;
  startButton.textContent = 'Start';
  queueButton.hidden = false;
  queueButton.textContent = paired ? 'Add both to queue' : 'Add to queue';
  queueButton.classList.toggle('primary', paired);
}

/**
 * A cloud run starts at once, and its cloud (claude.ai, Codex Cloud) picks
 * its model and permissions: those fields, the second agent and the queue
 * step aside.
 */
function showCloudFields({
  cloud,
  queueButton,
  startButton,
  also,
  agentModel,
  permissions,
  queueHint,
}: Pick<
  ReturnType<typeof layout>,
  | 'cloud'
  | 'queueButton'
  | 'startButton'
  | 'also'
  | 'agentModel'
  | 'permissions'
  | 'queueHint'
>): void {
  const inCloud = cloud.where === 'cloud';
  for (const part of [also.element, agentModel, permissions, queueHint])
    part.hidden = inCloud;
  if (!inCloud) return;
  queueButton.hidden = true;
  startButton.hidden = false;
  startButton.textContent = 'Start in the cloud';
}

/** Starts on Start or Ctrl+Enter in the prompt; queues on Add to queue. */
function onSubmit(
  parts: Pick<
    ReturnType<typeof layout>,
    'element' | 'promptInput' | 'queueButton'
  >,
  submit: (queue: boolean) => void,
): void {
  parts.queueButton.addEventListener('click', () => submit(true));
  parts.element.addEventListener('submit', (event) => {
    event.preventDefault();
    submit(false);
  });
  parts.promptInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      submit(false);
    }
  });
}

/** The form's fields, made once. */
function layout(
  context: RunsContext,
  links: Pick<NewRunFormOptions, 'editProjects' | 'openSettings'>,
) {
  const choice = createProjectChoice(context);
  const modeSelect = createPicker({
    className: 'field new-run-mode',
    choices: labelled(RunPermissionMode.options, PERMISSION_MODE_LABEL),
    value: 'acceptEdits',
  });
  // Each agent by the connection the chosen project's identity picks.
  const agent = createAgentChoice(context, {
    project: () =>
      context.projects().find((project) => project.id === choice.projectId),
  });
  choice.onChange(() => agent.rename());
  const also = createAlsoChoice(context);
  const cloud = createCloudChoice(context);
  const askCloud = () =>
    cloud.update(agent.harness, choice.projectId, choice.folder);
  agent.onChange(askCloud);
  choice.onChange(askCloud);
  const promptInput = el('textarea', {
    className: 'field new-run-prompt',
    rows: 6,
  });
  const describe = (name: string) => {
    promptInput.placeholder = `What should ${name} do? (Ctrl+Enter to start)`;
  };
  describe(RUN_HARNESSES[agent.harness].name);
  agent.onChange(describe);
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
  const noFolders = el(
    'p',
    { className: 'hint new-run-none' },
    'Agents work in a folder linked to a project. ',
    el('button', {
      type: 'button',
      className: 'new-run-link',
      textContent: 'Link a folder',
      onclick: () => links.editProjects(),
    }),
  );
  const task = createFormTask();
  choice.onChange(() => {
    // A run in another project would not show with the task.
    if (task.value && task.value.projectId !== choice.projectId)
      task.set(undefined);
    prompts.render();
  });
  const agentModel = field('Model', agent.modelSelect);
  const permissions = field('Permissions', modeSelect);
  const queueHint = el(
    'p',
    { className: 'hint new-run-queue-hint' },
    'A queued run waits its turn, then works on a new Git branch in its own copy of the folder, so you can review its changes later. ',
    el('button', {
      type: 'button',
      className: 'new-run-link',
      textContent: 'How many run at a time',
      onclick: () => links.openSettings('agents'),
    }),
  );
  const prompts = createPromptTools(
    context,
    promptInput,
    () => choice.projectId,
  );
  const element = el(
    'form',
    { className: 'new-run' },
    el('h2', { textContent: 'New run' }),
    agent.hint,
    noFolders,
    task.element,
    ...choice.fields,
    el(
      'div',
      { className: 'new-run-agent' },
      field('Agent', agent.harnessSelect),
      agentModel,
    ),
    cloud.element,
    also.element,
    permissions,
    prompts.field,
    el('div', { className: 'new-run-actions' }, queueButton, startButton),
    queueHint,
    cloud.dialog,
  );
  return {
    element,
    choice,
    modeSelect,
    promptInput,
    startButton,
    queueButton,
    noFolders,
    task,
    agent,
    also,
    cloud,
    askCloud,
    agentModel,
    permissions,
    queueHint,
    prompts,
  };
}
