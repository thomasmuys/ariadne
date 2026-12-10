import type {
  CreatePicker,
  EditorPicker,
  EditorPickerChoice,
} from './editor-options.ts';

/** A stand-in for the app's picker in the editor's tests. */
export interface TestPicker extends EditorPicker {
  choices: readonly EditorPickerChoice[];
  /** Picks `value` as a user would: sets it and fires `change`. */
  pick(value: string): void;
}

/**
 * Makes a stand-in for the app's picker: a button that keeps its choices,
 * as the app's does, and reads like a select.
 */
export const createTestPicker: CreatePicker = ({ className, label }) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `picker ${className}`;
  button.setAttribute('aria-label', label);
  let value = '';
  const picker = Object.assign(button, {
    open: false,
    choices: [] as readonly EditorPickerChoice[],
    setChoices(choices: readonly EditorPickerChoice[]) {
      picker.choices = choices;
      if (!choices.some((choice) => choice.value === value)) {
        value = choices[0]?.value ?? '';
      }
    },
    pick(next: string) {
      picker.value = next;
      picker.dispatchEvent(new Event('change', { bubbles: true }));
    },
  });
  Object.defineProperty(picker, 'value', {
    get: () => value,
    set: (next: string) => {
      value = picker.choices.some((choice) => choice.value === next)
        ? next
        : '';
    },
  });
  return picker;
};
