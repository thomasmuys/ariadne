import {
  LAYOUT_KEY,
  TASK_LAYOUTS,
  type TasksContext,
  type TasksLayout,
} from './tasks-context.ts';

const LAYOUT_NAMES: Record<TasksLayout, string> = {
  list: 'List',
  board: 'Board',
  table: 'Table',
  calendar: 'Calendar',
};

/** The layout last chosen, or the list. */
export function storedLayout(storage: Pick<Storage, 'getItem'>): TasksLayout {
  try {
    const stored = storage.getItem(LAYOUT_KEY);
    return TASK_LAYOUTS.find((layout) => layout === stored) ?? 'list';
  } catch {
    // Storage unavailable: start on the list.
    return 'list';
  }
}

export interface LayoutSwitch {
  readonly element: HTMLElement;
  /** Marks the layout shown. */
  render(): void;
}

/** Buttons that switch between the layouts and remember the choice. */
export function createLayoutSwitch(context: TasksContext): LayoutSwitch {
  const element = document.createElement('div');
  element.className = 'task-layouts';
  element.setAttribute('role', 'group');
  element.setAttribute('aria-label', 'Layout');
  const buttons = TASK_LAYOUTS.map((value) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.layout = value;
    button.textContent = LAYOUT_NAMES[value];
    button.addEventListener('click', () => setLayout(value));
    return button;
  });
  element.append(...buttons);

  function setLayout(value: TasksLayout): void {
    if (context.layout === value) return;
    context.layout = value;
    try {
      context.storage.setItem(LAYOUT_KEY, value);
    } catch {
      // Not remembered, but the switch still works.
    }
    context.render();
  }

  return {
    element,
    render() {
      for (const button of buttons) {
        button.setAttribute(
          'aria-pressed',
          String(button.dataset.layout === context.layout),
        );
      }
    },
  };
}
