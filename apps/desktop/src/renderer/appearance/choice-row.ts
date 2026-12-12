import { el } from '../dom.ts';

export interface ChoiceRow<T extends string> {
  row: HTMLElement;
  /** Marks `value` as the one chosen. */
  mark(value: T): void;
}

/**
 * One row of choices: a label, then the options as a segmented control
 * (docs/design.md). `pick` hears the option pressed.
 */
export function choiceRow<T extends string>(options: {
  id: string;
  label: string;
  values: readonly T[];
  labels: Record<T, string>;
  pick: (value: T) => void;
  /** Draws more before an option's words, such as a colour swatch. */
  decorate?: (value: T) => Node;
}): ChoiceRow<T> {
  const { id, label, values, labels, pick, decorate } = options;
  const title = el('span', {
    id: `${id}-label`,
    className: 'appearance-label',
    textContent: label,
  });
  const group = el('div', { className: 'segmented' });
  group.setAttribute('role', 'group');
  group.setAttribute('aria-labelledby', title.id);
  const buttons = values.map((value) => {
    const button = el('button', { type: 'button' });
    button.dataset.value = value;
    if (decorate) {
      button.classList.add('with-swatch');
      button.append(decorate(value));
    }
    button.append(labels[value]);
    button.addEventListener('click', () => pick(value));
    return button;
  });
  group.append(...buttons);
  return {
    row: el('div', { id, className: 'appearance-setting' }, title, group),
    mark(value) {
      for (const button of buttons)
        button.setAttribute(
          'aria-pressed',
          String(button.dataset.value === value),
        );
    },
  };
}
