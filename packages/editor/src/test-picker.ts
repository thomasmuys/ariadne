import type {
  CreatePicker,
  EditorPicker,
  EditorPickerChoice,
} from './editor-options.ts';

/** A stand-in for the app's picker in the editor's tests. */
export interface TestPicker extends EditorPicker {
  choices: readonly EditorPickerChoice[];
  open: boolean;
  /** Picks `value` as a user would: sets it and fires `change`. */
  pick(value: string): void;
  /**
   * Opens its menu as the app's picker does: a listbox right after the
   * button. Returns its first option.
   */
  openMenu(): HTMLElement;
  /** Closes the menu and fires `close`. */
  closeMenu(): void;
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
    openMenu() {
      const list = document.createElement('div');
      list.setAttribute('role', 'listbox');
      const option = document.createElement('div');
      option.setAttribute('role', 'option');
      option.textContent = picker.choices[0]?.text ?? '';
      list.append(option);
      picker.after(list);
      picker.open = true;
      return option;
    },
    closeMenu() {
      picker.nextElementSibling?.remove();
      picker.open = false;
      picker.dispatchEvent(new Event('close'));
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

/** Whether the node view drawn as `dom` keeps `event` from the editor. */
export function nodeViewStops(dom: Element, event: Event): boolean {
  const desc = (dom as Element & { pmViewDesc?: ViewDesc }).pmViewDesc;
  return desc?.stopEvent(event) ?? false;
}

interface ViewDesc {
  stopEvent(event: Event): boolean;
}
