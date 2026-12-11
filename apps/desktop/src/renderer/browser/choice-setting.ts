import { el } from '../dom.ts';
import { errorText } from '../error-text.ts';
import { createPicker } from '../picker/picker.ts';
import type { SettingsPart } from '../settings/settings-section.ts';

/** One choice of a Settings › Browser picker, kept in main. */
export interface ChoiceSetting<T extends string> {
  /** The picker's id, which its label names. */
  id: string;
  heading: string;
  label: string;
  choices: readonly { value: T; text: string }[];
  /** What each choice does, said under the picker. */
  notes: Record<T, string>;
  get(): Promise<T>;
  /** Changes made in any window, this one's included. */
  on(listener: (value: T) => void): () => void;
  set(value: T): Promise<void>;
}

/**
 * A Settings › Browser choice: a heading, a labelled picker and a note on
 * what the choice does. Follows changes from other windows; a choice being
 * sent stays shown until main answers.
 */
export function mountChoiceSetting<T extends string>(
  root: HTMLElement,
  setting: ChoiceSetting<T>,
): SettingsPart {
  let saved: T | undefined;
  /** The choice on its way to main, shown over what main last said. */
  let pending: T | undefined;
  const picker = createPicker({ className: 'field' });
  picker.id = setting.id;
  picker.setChoices(setting.choices);
  picker.disabled = true;
  const note = el('p', { className: 'settings-intro' });
  const message = el('p', { className: 'settings-browser-error' });
  message.setAttribute('role', 'alert');
  message.hidden = true;
  root.append(
    el('h3', { className: 'settings-subhead', textContent: setting.heading }),
    el(
      'div',
      { className: 'settings-field' },
      el('label', { htmlFor: picker.id, textContent: setting.label }),
      picker,
    ),
    note,
    message,
  );

  function render(): void {
    const shown = pending ?? saved;
    if (!shown) return;
    picker.value = shown;
    picker.disabled = false;
    note.textContent = setting.notes[shown];
  }

  const fail = (error: unknown) => {
    message.textContent = errorText(error);
    message.hidden = false;
  };

  picker.addEventListener('change', () => {
    const value = setting.choices.find(
      (choice) => choice.value === picker.value,
    )?.value;
    if (!value) return;
    pending = value;
    message.hidden = true;
    render();
    setting.set(value).then(
      () => {
        if (pending !== value) return;
        pending = undefined;
        saved = value;
        render();
      },
      (error: unknown) => {
        // A later choice is on its way: this one's refusal no longer matters.
        if (pending !== value) return;
        pending = undefined;
        fail(error);
        render();
      },
    );
  });

  // Changes reach a window in order, so the last one in is main's choice.
  setting.on((value) => {
    saved = value;
    render();
  });
  return {
    show: () =>
      void setting.get().then((value) => {
        // A change pushed meanwhile is newer than this answer.
        saved ??= value;
        render();
      }, fail),
  };
}
