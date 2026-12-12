/** The task view's fields whose popups a redraw would close or reset. */
const HELD_FIELDS =
  '.task-due, .task-priority, .task-kind-select, .task-parent-select, .task-sprint-select, .task-field-value, .task-repeat-gap-input, .task-reminder-at *, [aria-expanded="true"], .date-picker-panel *';

/**
 * Whether the user is in a field inside `root`: a redraw would rebuild it,
 * losing a half-typed date or closing an open menu (any picker whose menu
 * is open, or a date picker's popover).
 */
export function editingField(root: HTMLElement): boolean {
  const active = document.activeElement;
  return (
    active instanceof HTMLElement &&
    root.contains(active) &&
    active.matches(HELD_FIELDS)
  );
}
