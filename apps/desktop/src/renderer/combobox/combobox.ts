/** A text field whose suggestions show in a listbox under it. */
export type ComboboxField = HTMLInputElement | HTMLTextAreaElement;

/**
 * Ties `field` to the listbox `listId` that shows its suggestions, closed
 * at first (or `open`). A one-line field becomes a combobox. A textarea
 * takes no role but its own textbox, which may not say whether it is
 * expanded, so it only says that it suggests from that list; the option
 * it points at (`aria-activedescendant`) still reads out as it moves.
 */
export function makeCombobox(
  field: ComboboxField,
  listId: string,
  open = false,
): void {
  if (field instanceof HTMLInputElement) field.setAttribute('role', 'combobox');
  field.setAttribute('aria-autocomplete', 'list');
  field.setAttribute('aria-controls', listId);
  showComboboxOpen(field, open);
}

/** Says whether `field`'s list shows, where its role allows that. */
export function showComboboxOpen(field: ComboboxField, open: boolean): void {
  if (field.getAttribute('role') === 'combobox')
    field.setAttribute('aria-expanded', String(open));
  else field.removeAttribute('aria-expanded');
}
