import { el } from './dom.ts';

/**
 * A one-line name field that saves `onSave(name)` when left or on Enter,
 * if it changed. Escape puts the stored name back.
 */
export function nameInput(
  value: string,
  label: string,
  onSave: (name: string) => void,
  maxLength = 40,
): HTMLInputElement {
  const input = el('input', { value, maxLength });
  input.setAttribute('aria-label', label);
  // Marks typing not saved yet, so a redraw waits for it.
  input.addEventListener('input', () => {
    input.dataset.typed = 'true';
  });
  const save = () => {
    delete input.dataset.typed;
    if (input.value.trim() !== value) onSave(input.value);
  };
  input.addEventListener('blur', save);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      save();
    }
    if (event.key === 'Escape' && input.value !== value) {
      event.preventDefault();
      event.stopPropagation();
      delete input.dataset.typed;
      input.value = value;
    }
  });
  return input;
}
