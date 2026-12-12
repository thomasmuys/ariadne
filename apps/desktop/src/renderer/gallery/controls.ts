/**
 * The gallery's controls: buttons, fields, pickers, checkboxes and the
 * segmented switch, each drawn by the code the views use.
 */
import { createDatePicker } from '../date-picker/date-picker.ts';
import { button, el } from '../dom.ts';
import { showFieldProblem } from '../field-problem/field-problem.ts';
import { icon, iconButton } from '../icons.ts';
import { createPicker } from '../picker/picker.ts';
import { createTimeField } from '../time-field/time-field.ts';
import { type GallerySection, specimen, specimenRow } from './specimen.ts';

const nothing = () => undefined;

/** A button with `className`, drawn as views draw it. */
function sample(text: string, className = '', disabled = false) {
  return button(text, nothing, { className, disabled });
}

/** A button with an icon before its words (`.with-icon`). */
function withIcon(text: string, className: string): HTMLButtonElement {
  const element = sample('', `with-icon ${className}`.trim());
  element.append(icon('plus'), text);
  return element;
}

/** The buttons' kinds, each at full size, small and disabled. */
function buttonRows(): HTMLElement[] {
  const kinds = [
    ['Secondary', ''],
    ['Primary', 'primary'],
    ['Quiet', 'quiet'],
    ['Danger', 'danger'],
  ] as const;
  const row = (label: string, extra: string, disabled = false) =>
    specimenRow(
      label,
      ...kinds.map(([name, className]) =>
        specimen(name, sample(name, `${className} ${extra}`.trim(), disabled)),
      ),
    );
  const pressed = sample('Pressed', 'quiet small');
  pressed.setAttribute('aria-pressed', 'true');
  const busy = sample('Saving…', 'primary', true);
  busy.setAttribute('aria-busy', 'true');
  return [
    row('Default size', ''),
    row('Small', 'small'),
    row('Disabled', '', true),
    specimenRow(
      'With icons',
      specimen('Icon and word', withIcon('New task', '')),
      specimen('Quiet, small', withIcon('Add', 'quiet small')),
      specimen('Icon alone', iconButton('close', 'Close')),
      specimen('Star, on', starOn()),
      specimen('Pressed', pressed),
      specimen('Busy', busy),
    ),
  ];
}

function starOn(): HTMLButtonElement {
  const star = iconButton('star', 'Remove from favourites');
  star.setAttribute('aria-pressed', 'true');
  return star;
}

/** A labelled text field in one state. */
function textField(
  label: string,
  props: Partial<HTMLInputElement>,
  className = 'field',
): HTMLElement {
  const input = el('input', { className, ...props });
  input.setAttribute('aria-label', label);
  return specimen(label, input);
}

function fieldRows(): HTMLElement[] {
  const invalid = textField('Invalid', { value: 'not a time' });
  const wrong = invalid.querySelector('input');
  if (wrong) showFieldProblem(wrong, 'Type a time, such as 9:30 or 14:00.');
  const area = el('textarea', {
    className: 'field',
    rows: 3,
    value: 'A text area pads its lines instead of taking the control height.',
  });
  area.setAttribute('aria-label', 'Notes');
  return [
    specimenRow(
      'Text',
      textField('Empty', { placeholder: 'Name the project' }),
      textField('Filled', { value: 'Game design notes' }),
      textField('Small', { value: 'In a header' }, 'field small'),
      textField('Disabled', { value: 'Read only', disabled: true }),
      invalid,
    ),
    specimenRow('Text area', specimen('Text area', area)),
  ];
}

const FRUIT = [
  { value: 'apple', text: 'Apple' },
  { value: 'pear', text: 'Pear' },
  { value: 'plum', text: 'Plum', disabled: true, title: 'Out of season' },
];

function pickerRows(): HTMLElement[] {
  const picker = (
    caption: string,
    options: Parameters<typeof createPicker>[0],
  ) => specimen(caption, createPicker({ choices: FRUIT, ...options }));
  const date = (caption: string, value: string, className = 'field') =>
    specimen(
      caption,
      createDatePicker({
        className,
        value,
        label: caption,
        placeholder: 'Set date',
      }),
    );
  const disabled = createPicker({
    className: 'field',
    choices: FRUIT,
    value: 'pear',
    label: 'Disabled',
  });
  disabled.disabled = true;
  return [
    specimenRow(
      'Picker',
      picker('Chosen', { className: 'field', value: 'apple', label: 'Fruit' }),
      picker('Nothing chosen', {
        className: 'field',
        label: 'Fruit',
        placeholder: 'Pick a fruit',
      }),
      picker('Small', {
        className: 'field small',
        value: 'pear',
        label: 'Fruit',
      }),
      specimen('Disabled', disabled),
    ),
    specimenRow(
      'Date and time',
      date('Date set', '2026-12-14'),
      date('No date', ''),
      date('Small', '2026-12-24', 'field small'),
      specimen('Time', createTimeField({ value: '09:30', label: 'Time' })),
      specimen('No time', createTimeField({ label: 'Time, empty' })),
    ),
  ];
}

/** A checkbox or radio button with its label, as `theme.css` draws it. */
function choice(
  type: 'checkbox' | 'radio',
  text: string,
  state: { checked?: boolean; mixed?: boolean; disabled?: boolean } = {},
): HTMLElement {
  const input = el('input', {
    type,
    name: `gallery-${type}`,
    checked: state.checked ?? false,
    disabled: state.disabled ?? false,
    indeterminate: state.mixed ?? false,
  });
  return specimen(
    text,
    el('label', { className: 'gallery-choice' }, input, text),
  );
}

function segmented(): HTMLElement {
  const group = el('div', { className: 'segmented' });
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', 'Layout');
  const names = ['List', 'Board', 'Table'];
  const buttons = names.map((name) =>
    button(name, () => {
      for (const other of buttons)
        other.setAttribute('aria-pressed', String(other.textContent === name));
    }),
  );
  buttons.forEach((each, at) =>
    each.setAttribute('aria-pressed', String(at === 0)),
  );
  group.append(...buttons);
  return group;
}

function choiceRows(): HTMLElement[] {
  return [
    specimenRow(
      'Checkbox',
      choice('checkbox', 'Off'),
      choice('checkbox', 'On', { checked: true }),
      choice('checkbox', 'Mixed', { mixed: true }),
      choice('checkbox', 'Disabled', { disabled: true }),
      choice('checkbox', 'On, disabled', { checked: true, disabled: true }),
    ),
    specimenRow(
      'Radio',
      choice('radio', 'Chosen', { checked: true }),
      choice('radio', 'Not chosen'),
      choice('radio', 'Disabled', { disabled: true }),
    ),
    specimenRow('Segmented', specimen('First chosen', segmented())),
  ];
}

export const CONTROL_SECTIONS: readonly GallerySection[] = [
  { id: 'gallery-buttons', title: 'Buttons', draw: buttonRows },
  { id: 'gallery-fields', title: 'Fields', draw: fieldRows },
  { id: 'gallery-pickers', title: 'Pickers', draw: pickerRows },
  { id: 'gallery-choices', title: 'Checkboxes and switches', draw: choiceRows },
];
