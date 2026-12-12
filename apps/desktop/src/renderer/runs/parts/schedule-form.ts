import {
  RunPermissionMode,
  ScheduleRepeat,
  type RunSchedule,
  type ScheduleFields,
} from '@ariadne/contracts';
import { button, el } from '../../dom.ts';
import { labelled } from '../../picker/choices.ts';
import { createPicker } from '../../picker/picker.ts';
import { createTimeField } from '../../time-field/time-field.ts';
import { PERMISSION_MODE_LABEL } from '../state/run-text.ts';
import { REPEAT_LABEL, WEEKDAY_NAMES } from '../state/schedule-text.ts';
import { createAgentChoice } from './agent-choice.ts';
import type { RunsContext } from './context.ts';
import { createProjectChoice, field } from './project-choice.ts';
import { createPromptTools } from './prompt-tools.ts';
import { latestAnswer, type Asked } from '../../latest-answer.ts';

export interface ScheduleForm {
  readonly element: HTMLFormElement;
  /** The schedule being edited; undefined for a new one. */
  readonly editing: string | undefined;
  /** Fills the form in: empty for a new schedule, or from one to edit. */
  open(schedule?: RunSchedule): void;
  /** Redraws the project choices, unless the user is in the form. */
  projectsChanged(): void;
  setConnected(): void;
  focus(): void;
  /** The view is left: drops answers on their way. */
  cancel(): void;
}

interface ScheduleFormOptions {
  context: RunsContext;
  /**
   * The host saved the schedule. `current` is false when the form was
   * closed, opened again or left while the save was on its way.
   */
  saved(schedule: RunSchedule, current: boolean): void;
  /** The user left the form without saving. */
  closed(): void;
}

/** The form that makes or changes a schedule. */
export function createScheduleForm({
  context,
  saved,
  closed,
}: ScheduleFormOptions): ScheduleForm {
  const parts = layout(context, closed);
  const { element, choice, agent, saveButton } = parts;
  let editing: string | undefined;
  /** Every open of the form and leaving the view drop the last opening. */
  const openings = latestAnswer();
  /** The opening whose save is on its way, if one is. */
  let saving: Asked | undefined;
  /** Whether a save of the form as opened now is on its way. */
  const savingThis = () => saving !== undefined && !saving.stale();
  /** The schedule's own project or folder can no longer run: pick another. */
  let unmatched = false;
  let renderLater = false;

  function renderButtons(): void {
    parts.prompts.render();
    saveButton.disabled =
      savingThis() || unmatched || !context.connected || !choice.any;
    parts.noFolders.hidden = choice.any;
    parts.unmatched.hidden = !unmatched;
  }

  choice.onChange(() => {
    unmatched = false;
    renderButtons();
  });

  function fields(): ScheduleFields | undefined {
    const prompt = parts.promptInput.value.trim();
    const { projectId, folder } = choice;
    if (!prompt || !projectId || !parts.timeInput.value) return undefined;
    const repeat = ScheduleRepeat.parse(parts.repeatSelect.value);
    return {
      projectId,
      folder: folder ?? null,
      prompt,
      harness: agent.harness,
      model: agent.model ?? null,
      permissionMode: RunPermissionMode.parse(parts.modeSelect.value),
      queue: parts.queueBox.checked,
      when: {
        repeat,
        weekday: repeat === 'weekly' ? Number(parts.daySelect.value) : null,
        time: parts.timeInput.value,
      },
    };
  }

  async function save(): Promise<void> {
    const input = fields();
    if (!input || savingThis() || unmatched || !context.connected) {
      if (!input)
        (parts.promptInput.value.trim()
          ? parts.timeInput
          : parts.promptInput
        ).focus();
      return;
    }
    const id = editing;
    const mine = openings.last();
    saving = mine;
    renderButtons();
    try {
      const schedule =
        id === undefined
          ? await context.api.call('schedules.create', input)
          : await context.api.call('schedules.update', { id, ...input });
      saved(schedule, !mine.stale() && context.visible);
    } finally {
      if (saving === mine) saving = undefined;
      renderButtons();
    }
  }

  element.addEventListener('submit', (event) => {
    event.preventDefault();
    void save().catch(context.onError);
  });
  element.addEventListener('focusout', (event) => {
    if (!renderLater || element.contains(event.relatedTarget as Node | null))
      return;
    renderLater = false;
    choice.render();
    renderButtons();
  });

  return {
    element,
    get editing() {
      return editing;
    },
    open(schedule) {
      openings.drop();
      editing = schedule?.id;
      parts.heading.textContent = schedule ? 'Edit schedule' : 'New schedule';
      saveButton.textContent = schedule ? 'Save' : 'Add schedule';
      const matched = fill(parts, schedule, context.selectedProject());
      // A new schedule starts from the first project that can run.
      unmatched = schedule !== undefined && !matched;
      renderButtons();
    },
    projectsChanged() {
      if (element.contains(document.activeElement)) renderLater = true;
      else {
        choice.render();
        renderButtons();
      }
    },
    setConnected: renderButtons,
    focus() {
      parts.promptInput.focus();
    },
    cancel() {
      openings.drop();
      agent.cancel();
    },
  };
}

/** What a new schedule starts from: weekdays at eight, like a work day. */
function newSchedule(projectId: string): Omit<RunSchedule, 'id' | 'title'> {
  return {
    projectId,
    folder: null,
    prompt: '',
    harness: 'claude',
    model: null,
    permissionMode: 'acceptEdits',
    queue: false,
    when: { repeat: 'weekdays', weekday: null, time: '08:00' },
    archivedProject: null,
    paused: false,
    nextRunAt: null,
    lastRunId: null,
    lastRunAt: null,
    problem: null,
    createdAt: '',
    updatedAt: '',
  };
}

/**
 * Puts a schedule's fields in the form, or a new one's defaults. False when
 * the schedule's project or folder is no longer one it can run in.
 */
function fill(
  parts: ReturnType<typeof layout>,
  schedule: RunSchedule | undefined,
  selectedProject: string | undefined,
): boolean {
  const values = schedule ?? newSchedule(selectedProject ?? '');
  const { when } = values;
  const matched = parts.choice.pick(
    values.projectId,
    schedule ? values.folder : undefined,
  );
  parts.agent.set(values.harness, values.model);
  parts.modeSelect.value = values.permissionMode;
  parts.queueBox.checked = values.queue;
  parts.promptInput.value = values.prompt;
  parts.repeatSelect.value = when.repeat;
  parts.daySelect.value = String(when.weekday ?? new Date().getDay());
  parts.timeInput.value = when.time;
  parts.showDay();
  return matched;
}

/** The form's fields, made once. */
function layout(context: RunsContext, closed: () => void) {
  const choice = createProjectChoice(context);
  const agent = createAgentChoice(context);
  const modeSelect = createPicker({
    className: 'field new-run-mode',
    choices: labelled(RunPermissionMode.options, PERMISSION_MODE_LABEL),
    value: 'acceptEdits',
  });
  const repeatSelect = createPicker({
    className: 'field schedule-repeat',
    choices: labelled(ScheduleRepeat.options, REPEAT_LABEL),
    value: 'weekdays',
  });
  const daySelect = createPicker({
    className: 'field schedule-day',
    choices: WEEKDAY_NAMES.map((name, day) => ({
      value: String(day),
      text: name,
    })),
  });
  const dayField = field('Day', daySelect);
  const showDay = () => {
    dayField.hidden = repeatSelect.value !== 'weekly';
  };
  repeatSelect.addEventListener('change', showDay);
  const timeInput = createTimeField({
    className: 'schedule-time',
    required: true,
  });
  const queueBox = el('input', { type: 'checkbox' });
  const promptInput = el('textarea', {
    className: 'field new-run-prompt',
    rows: 5,
    placeholder: 'What should the agent do each time?',
  });
  const noFolders = el('p', {
    className: 'hint new-run-none',
    textContent: 'Agents work in a folder linked to a project. Link one first.',
  });
  const unmatched = el('p', {
    className: 'hint schedule-unmatched',
    textContent:
      "This schedule's project or folder no longer links a folder it can run in. Pick one to save it.",
  });
  const prompts = createPromptTools(
    context,
    promptInput,
    () => choice.projectId,
  );
  const heading = el('h2', { textContent: 'New schedule' });
  const saveButton = el('button', {
    type: 'submit',
    className: 'primary schedule-save',
    textContent: 'Add schedule',
  });
  const element = el(
    'form',
    { className: 'new-run schedule-form' },
    heading,
    noFolders,
    unmatched,
    ...choice.fields,
    el(
      'div',
      { className: 'new-run-agent' },
      field('Agent', agent.harnessSelect),
      field('Model', agent.modelSelect),
    ),
    field('Permissions', modeSelect),
    el(
      'div',
      { className: 'new-run-agent schedule-when' },
      field('Repeat', repeatSelect),
      dayField,
      field('Time', timeInput),
    ),
    prompts.field,
    el(
      'label',
      { className: 'schedule-queue' },
      queueBox,
      ' Add each run to the queue, to work on a new Git branch for review',
    ),
    el(
      'div',
      { className: 'new-run-actions' },
      button('Cancel', closed, { className: 'quiet' }),
      saveButton,
    ),
  );
  return {
    element,
    heading,
    choice,
    agent,
    modeSelect,
    repeatSelect,
    daySelect,
    showDay,
    timeInput,
    queueBox,
    promptInput,
    noFolders,
    unmatched,
    saveButton,
    prompts,
  };
}
