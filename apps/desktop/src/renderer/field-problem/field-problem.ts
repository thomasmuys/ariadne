import { el } from '../dom.ts';

/** The words shown after each field that has a problem. */
const shown = new WeakMap<HTMLElement, HTMLElement>();
let lines = 0;

/**
 * Shows `words` right after `field`, in `--danger`, and marks the field
 * invalid (docs/design.md, Field): base.css gives it the danger border, and
 * the words describe it to screen readers. `''` takes both away. For a field
 * whose view has no message line of its own.
 */
export function showFieldProblem(field: HTMLElement, words: string): void {
  let line = shown.get(field);
  if (!words) {
    if (!line) return;
    line.remove();
    shown.delete(field);
    field.removeAttribute('aria-invalid');
    describe(field, line.id, false);
    return;
  }
  if (!line) {
    line = el('span', {
      id: `field-problem-${++lines}`,
      className: 'field-problem',
    });
    line.setAttribute('aria-live', 'polite');
    shown.set(field, line);
  }
  line.textContent = words;
  // Outside a label around the field, or the words join its name.
  const after = field.closest('label') ?? field;
  if (line.previousElementSibling !== after) after.after(line);
  field.setAttribute('aria-invalid', 'true');
  describe(field, line.id, true);
}

/** Adds `id` to the field's `aria-describedby`, or takes it out. */
function describe(field: HTMLElement, id: string, on: boolean): void {
  const ids = (field.getAttribute('aria-describedby') ?? '')
    .split(/\s+/)
    .filter((each) => each && each !== id);
  if (on) ids.push(id);
  if (ids.length) field.setAttribute('aria-describedby', ids.join(' '));
  else field.removeAttribute('aria-describedby');
}
