import {
  LABEL_COLORS,
  MAX_TASK_LABELS,
  type LabelColor,
  type Task,
  type TaskLabel,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../ipc.ts';
import { COLOR_LABELS, fillSelect } from './task-fields.ts';

export interface LabelPickerOptions {
  api: Pick<AriadneBridge, 'call'>;
  onError: (error: unknown) => void;
  /** The view's current copy of a task and of the labels. */
  task(id: string): Task | undefined;
  labels(): readonly TaskLabel[];
  /** A task came back from the host with new labels. */
  onTask(task: Task): void;
  /** Labels were created, changed or deleted: fetch tasks and labels again. */
  onLabelsChanged(): Promise<void>;
  /** Puts focus back where the picker was opened from, once it closes. */
  restoreFocus(taskId: string): void;
}

export interface LabelPicker {
  readonly element: HTMLElement;
  /** The task whose labels are shown, if the picker is open. */
  readonly openId: string | undefined;
  open(taskId: string, anchor: HTMLElement): void;
  close(restore?: boolean): void;
  /** Draws again from the view's tasks and labels. */
  render(): void;
}

/**
 * A small popup to put labels on a task, make new ones, recolour and delete
 * them. It lives outside the list, so the list can redraw while it is open.
 */
export function createLabelPicker({
  api,
  onError,
  task,
  labels,
  onTask,
  onLabelsChanged,
  restoreFocus,
}: LabelPickerOptions): LabelPicker {
  const element = document.createElement('div');
  element.className = 'label-picker';
  element.setAttribute('role', 'dialog');
  element.hidden = true;
  const title = document.createElement('h2');
  title.id = 'label-picker-title';
  title.className = 'visually-hidden';
  element.setAttribute('aria-labelledby', title.id);
  const search = document.createElement('input');
  search.className = 'label-search';
  search.placeholder = 'Find or create a label';
  search.maxLength = 40;
  search.setAttribute('aria-label', 'Find or create a label');
  const list = document.createElement('ul');
  const create = document.createElement('button');
  create.type = 'button';
  create.className = 'label-create';
  const status = document.createElement('p');
  status.className = 'label-picker-status';
  status.setAttribute('role', 'status');
  element.append(title, search, list, create, status);

  let openId: string | undefined;
  let anchor: HTMLElement | undefined;
  /**
   * The labels the user asked for. While a change is on its way this is the
   * truth, so a quick second click builds on the first, not on an older list.
   */
  let wanted: string[] = [];
  let inFlight = 0;

  const run = (work: Promise<unknown>) =>
    void work.catch((error: unknown) => {
      onError(error);
      status.textContent = 'That did not work. Try again.';
    });

  function send(id: string): Promise<void> {
    inFlight += 1;
    const labelsNow = [...wanted];
    return api.call('tasks.setFields', { id, labels: labelsNow }).then(
      (changed) => {
        inFlight -= 1;
        // Only the last answer settles what is shown.
        if (inFlight === 0) onTask(changed);
        render();
      },
      (error: unknown) => {
        inFlight -= 1;
        if (inFlight === 0) wanted = [...(task(id)?.labels ?? [])];
        render();
        throw error;
      },
    );
  }

  function toggle(labelId: string, on: boolean): void {
    const id = openId;
    if (!id) return;
    if (on && !wanted.includes(labelId)) {
      if (wanted.length >= MAX_TASK_LABELS) {
        status.textContent = `A task can have at most ${MAX_TASK_LABELS} labels.`;
        render();
        return;
      }
      wanted = [...wanted, labelId];
    } else if (!on) wanted = wanted.filter((l) => l !== labelId);
    status.textContent = '';
    run(send(id));
    render();
  }

  async function createLabel(name: string): Promise<void> {
    const id = openId;
    const label = await api.call('taskLabels.create', { name });
    search.value = '';
    await onLabelsChanged();
    if (id && openId === id) toggle(label.id, true);
    search.focus();
  }

  function setColor(label: TaskLabel, color: LabelColor): void {
    run(
      api
        .call('taskLabels.update', { id: label.id, color })
        .then(() => onLabelsChanged()),
    );
  }

  function remove(button: HTMLButtonElement, label: TaskLabel): void {
    if (button.dataset.armed !== 'true') {
      button.dataset.armed = 'true';
      button.textContent = 'Delete?';
      button.setAttribute(
        'aria-label',
        `Press again to delete the label ${label.name} from every task`,
      );
      return;
    }
    run(
      api.call('taskLabels.delete', { id: label.id }).then(async () => {
        wanted = wanted.filter((l) => l !== label.id);
        status.textContent = `Deleted the label ${label.name}.`;
        await onLabelsChanged();
        search.focus();
      }),
    );
  }

  /** The labels that match what is typed, by name. */
  function matches(): TaskLabel[] {
    const query = search.value.trim().toLowerCase();
    return labels().filter((label) => label.name.toLowerCase().includes(query));
  }

  function render(): void {
    if (!openId) return;
    const current = task(openId);
    if (!current) {
      close(false);
      return;
    }
    if (inFlight === 0) wanted = [...current.labels];
    title.textContent = `Labels for ${current.key}`;
    const focusKey = (document.activeElement as HTMLElement | null)?.dataset
      .pickerKey;
    list.replaceChildren(
      ...matches().map((label) => {
        const item = document.createElement('li');
        item.dataset.color = label.color;
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.id = `label-${label.id}`;
        box.checked = wanted.includes(label.id);
        box.dataset.pickerKey = `${label.id}:on`;
        box.addEventListener('change', () => toggle(label.id, box.checked));
        const name = document.createElement('label');
        name.htmlFor = box.id;
        name.className = 'label-chip';
        name.dataset.color = label.color;
        name.textContent = label.name;
        const color = fillSelect(
          document.createElement('select'),
          LABEL_COLORS,
          COLOR_LABELS,
        );
        color.value = label.color;
        color.dataset.pickerKey = `${label.id}:color`;
        color.setAttribute('aria-label', `${label.name} colour`);
        color.addEventListener('change', () =>
          setColor(label, color.value as LabelColor),
        );
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'icon';
        del.textContent = '×';
        del.dataset.pickerKey = `${label.id}:delete`;
        del.setAttribute('aria-label', `Delete the label ${label.name}`);
        del.addEventListener('click', () => remove(del, label));
        item.append(box, name, color, del);
        return item;
      }),
    );
    const typed = search.value.replace(/\s+/g, ' ').trim();
    const exact = labels().some(
      (label) => label.name.toLowerCase() === typed.toLowerCase(),
    );
    create.hidden = !typed || exact;
    create.textContent = `Create “${typed}”`;
    if (focusKey) {
      element
        .querySelector<HTMLElement>(
          `[data-picker-key="${CSS.escape(focusKey)}"]`,
        )
        ?.focus();
    }
  }

  function place(): void {
    if (!anchor) return;
    const box = anchor.getBoundingClientRect();
    const width = element.offsetWidth || 260;
    const left = Math.max(8, Math.min(box.left, innerWidth - width - 8));
    element.style.left = `${left}px`;
    element.style.top = `${box.bottom + 4}px`;
  }

  function open(taskId: string, from: HTMLElement): void {
    openId = taskId;
    anchor = from;
    inFlight = 0;
    search.value = '';
    status.textContent = '';
    element.hidden = false;
    render();
    place();
    search.focus();
  }

  function close(restore = true): void {
    if (!openId) return;
    const was = openId;
    openId = undefined;
    anchor = undefined;
    element.hidden = true;
    if (restore) restoreFocus(was);
  }

  search.addEventListener('input', () => {
    status.textContent = '';
    render();
  });
  search.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    const typed = search.value.replace(/\s+/g, ' ').trim();
    if (!typed) return;
    const exact = labels().find(
      (label) => label.name.toLowerCase() === typed.toLowerCase(),
    );
    const only = matches();
    if (exact) toggle(exact.id, !wanted.includes(exact.id));
    else if (only.length === 1 && only[0]) {
      toggle(only[0].id, !wanted.includes(only[0].id));
    } else {
      run(createLabel(typed));
      return;
    }
    search.value = '';
    render();
  });
  create.addEventListener('click', () => {
    const typed = search.value.replace(/\s+/g, ' ').trim();
    if (typed) run(createLabel(typed));
  });
  element.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  });
  // A click elsewhere closes it, like a menu.
  document.addEventListener(
    'pointerdown',
    (event) => {
      const target = event.target as Node;
      if (openId && !element.contains(target) && !anchor?.contains(target)) {
        close(false);
      }
    },
    true,
  );
  // Tabbing out of it closes it too.
  element.addEventListener('focusout', (event) => {
    const to = event.relatedTarget as Node | null;
    if (openId && to && !element.contains(to)) close(false);
  });

  return {
    element,
    get openId() {
      return openId;
    },
    open,
    close,
    render,
  };
}
