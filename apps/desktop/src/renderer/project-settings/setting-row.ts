import { el } from '../dom.ts';

/**
 * One setting of a project: its label beside `control`, and a line of
 * `hint` under them when given. The control needs its id first.
 */
export function settingRow(
  control: HTMLElement,
  label: string,
  hint?: string,
): HTMLElement {
  const row = el(
    'div',
    { className: 'settings-field project-setting' },
    el('label', { htmlFor: control.id, textContent: label }),
    control,
  );
  if (hint) row.append(el('p', { className: 'hint', textContent: hint }));
  return row;
}
