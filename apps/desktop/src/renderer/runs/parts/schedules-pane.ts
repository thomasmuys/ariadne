import { type Project, type RunSchedule } from '@ariadne/contracts';
import { deleteButton } from '../../armed-button.ts';
import { nameOf } from '../../connection-names.ts';
import { button, el } from '../../dom.ts';
import { createEmptyState } from '../../empty-state.ts';
import { holdWhilePressed } from '../../press-guard.ts';
import { describeNext, describeWhen } from '../state/schedule-text.ts';
import type { RunsContext } from './context.ts';
import { createScheduleForm } from './schedule-form.ts';
import { latestAnswer } from '../../latest-answer.ts';

export interface SchedulesPane {
  readonly element: HTMLElement;
  /** Shows the list, and loads it. */
  open(): void;
  /** Fetches the schedules and draws them. */
  load(): void;
  projectsChanged(): void;
  setConnected(): void;
  /** The view is left: drops answers on their way. */
  cancel(): void;
}

interface SchedulesPaneOptions {
  context: RunsContext;
  /** Where a pressed button holds back redraws: the whole view. */
  area: HTMLElement;
  /** Opens a run a schedule started. */
  openRun(id: string): void;
}

/** Names a row's button, so focus finds it again after a redraw. */
function action(name: string, element: HTMLButtonElement): HTMLButtonElement {
  element.dataset['action'] = name;
  return element;
}

/**
 * Schedules: runs the host starts on its own at a set time, listed with
 * when each runs next, and the form that makes or changes one.
 */
export function createSchedulesPane({
  context,
  area,
  openRun,
}: SchedulesPaneOptions): SchedulesPane {
  let schedules: RunSchedule[] | undefined;
  /** Every load and every change the view makes drops older answers. */
  const answers = latestAnswer();
  const { listPart, listElement, newButton, empty } = listLayout(() => edit());
  const form = createScheduleForm({
    context,
    saved(schedule, current) {
      put(schedule);
      if (!current) return;
      showList();
      context.onNotice(`Schedule saved. ${describeNext(schedule)}.`);
    },
    closed: showList,
  });
  const element = el('div', { className: 'schedules-pane' }, listPart);
  const guard = holdWhilePressed(area, render);

  function showList(): void {
    const editing = form.editing;
    element.replaceChildren(listPart);
    render();
    const back = editing
      ? listElement.querySelector<HTMLElement>(
          `[data-schedule-id="${CSS.escape(editing)}"] [data-action="edit"]`,
        )
      : undefined;
    (back ?? newButton).focus();
  }

  function edit(schedule?: RunSchedule): void {
    form.open(schedule);
    element.replaceChildren(form.element);
    form.focus();
  }

  /** Takes a schedule the host answered with, over any older list. */
  function put(schedule: RunSchedule): void {
    answers.drop();
    schedules = withSchedule(schedules ?? [], schedule);
    render();
  }

  function change(id: string, call: () => Promise<RunSchedule | null>): void {
    answers.drop();
    call().then(
      (schedule) => {
        if (schedule) put(schedule);
        else {
          answers.drop();
          schedules = schedules?.filter((s) => s.id !== id);
          render();
        }
      },
      (error: unknown) => {
        context.onError(error);
        load();
      },
    );
  }

  const row = (schedule: RunSchedule) =>
    scheduleRow(schedule, {
      project: context.projects().find((p) => p.id === schedule.projectId),
      openRun,
      edit: () => edit(schedule),
      setPaused: (paused) =>
        change(schedule.id, () =>
          context.api.call('schedules.setPaused', { id: schedule.id, paused }),
        ),
      remove: () =>
        change(schedule.id, () =>
          context.api.call('schedules.delete', { id: schedule.id }),
        ),
    });

  const armed = holdWhileArmed(listElement, render);

  function render(): void {
    if (guard.held() || element.firstChild !== listPart) return;
    newButton.disabled = !context.connected;
    if (schedules === undefined) return;
    if (armed.held()) return;
    empty.show(schedules.length === 0);
    redrawKeepingFocus(listElement, schedules.map(row));
  }

  function load(): void {
    if (!context.connected) return;
    const mine = answers.ask();
    context.api.call('schedules.list', {}).then(
      (list) => {
        if (mine.stale() || !context.visible) return;
        schedules = list;
        render();
      },
      (error: unknown) => {
        if (!mine.stale()) context.onError(error);
      },
    );
  }

  return {
    element,
    open() {
      // A form being filled in stays, as the new run form keeps its draft.
      if (element.firstChild !== form.element) render();
      load();
    },
    load,
    projectsChanged() {
      form.projectsChanged();
      render();
    },
    setConnected() {
      form.setConnected();
      render();
    },
    cancel() {
      answers.drop();
      form.cancel();
    },
  };
}

/** What a schedule's row does when its buttons are pressed. */
interface RowActions {
  project: Project | undefined;
  openRun(id: string): void;
  edit(): void;
  setPaused(paused: boolean): void;
  remove(): void;
}

/** One schedule: what it does, when, and its buttons. */
function scheduleRow(
  schedule: RunSchedule,
  { project, openRun, edit, setPaused, remove }: RowActions,
): HTMLLIElement {
  const lastRun = schedule.lastRunId;
  const projectName = schedule.archivedProject ?? project?.name;
  const controls = {
    className: 'quiet small',
    disabled: schedule.archivedProject !== null,
  };
  const item = el(
    'li',
    { className: 'schedule-row' },
    el('span', { className: 'runs-item-title', textContent: schedule.title }),
    el(
      'span',
      { className: 'runs-item-meta' },
      `${describeWhen(schedule.when)} · ${nameOf(schedule.harness)}`,
      projectName ? ` · ${projectName}` : '',
    ),
    el('span', {
      className: 'runs-item-meta schedule-next',
      textContent: describeNext(schedule),
    }),
    ...(schedule.problem
      ? [
          el('span', {
            className: 'schedule-problem',
            textContent: `Last time it could not start: ${schedule.problem}`,
          }),
        ]
      : []),
    el(
      'span',
      { className: 'schedule-actions' },
      ...(lastRun
        ? [
            action(
              'last',
              button('Last run', () => openRun(lastRun), {
                className: 'quiet small',
              }),
            ),
          ]
        : []),
      action('edit', button('Edit', edit, controls)),
      action(
        'pause',
        button(
          schedule.paused ? 'Resume' : 'Pause',
          () => setPaused(!schedule.paused),
          controls,
        ),
      ),
      action('delete', deleteButton(schedule.title, remove)),
    ),
  );
  item.dataset['scheduleId'] = schedule.id;
  return item;
}

/** The list's heading, New schedule, a word on how schedules run, and the list. */
function listLayout(onNew: () => void) {
  const listElement = el('ul', { className: 'runs-list schedule-list' });
  listElement.setAttribute('aria-label', 'Schedules');
  const newButton = button('New schedule', onNew, {
    className: 'small schedule-new',
  });
  const empty = createEmptyState({
    text: 'No schedules yet. A schedule starts a run on its own, such as every weekday at 08:00.',
    compact: true,
    hidden: true,
  });
  const listPart = el(
    'section',
    { className: 'schedules' },
    el(
      'div',
      { className: 'schedules-head' },
      el('h2', { textContent: 'Schedules' }),
      newButton,
    ),
    el('p', {
      className: 'hint',
      textContent:
        'Ariadne starts each run at its time on this computer and tells you about it like any other run. A time missed while the computer slept or was off runs once, when it wakes or Ariadne starts again.',
    }),
    empty.element,
    listElement,
  );
  return { listPart, listElement, newButton, empty };
}

/** The list with `schedule` in it: in its old place, or added at the end. */
export function withSchedule(
  list: readonly RunSchedule[],
  schedule: RunSchedule,
): RunSchedule[] {
  return list.some((s) => s.id === schedule.id)
    ? list.map((s) => (s.id === schedule.id ? schedule : s))
    : [...list, schedule];
}

/** Puts `rows` in the list, keeping focus on the same button of the same row. */
function redrawKeepingFocus(list: HTMLElement, rows: HTMLElement[]): void {
  const focused = document.activeElement as HTMLElement | null;
  const inList = focused !== null && list.contains(focused);
  const rowId =
    focused?.closest<HTMLElement>('[data-schedule-id]')?.dataset['scheduleId'];
  const name = focused?.dataset['action'];
  list.replaceChildren(...rows);
  if (inList && rowId && name) {
    const row = list.querySelector<HTMLElement>(
      `[data-schedule-id="${CSS.escape(rowId)}"]`,
    );
    const target = row?.querySelector<HTMLElement>(
      `[data-action="${CSS.escape(name)}"]:enabled`,
    );
    (target ?? row?.querySelector<HTMLElement>('button:enabled'))?.focus();
  }
}

/**
 * Holds back redraws of `list` while a Delete in it waits for its second
 * press, which a redraw would undo, and redraws once it is disarmed.
 */
function holdWhileArmed(
  list: HTMLElement,
  redraw: () => void,
): { held(): boolean } {
  let later = false;
  const armed = () => list.querySelector('[data-armed="true"]') !== null;
  list.addEventListener('focusout', () => {
    if (!later) return;
    // After the blur has disarmed the button.
    queueMicrotask(() => {
      if (!later || armed()) return;
      later = false;
      redraw();
    });
  });
  return {
    held() {
      if (armed()) later = true;
      return later;
    },
  };
}
