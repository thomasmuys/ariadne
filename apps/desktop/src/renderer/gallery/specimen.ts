import { el } from '../dom.ts';

/** One group of the gallery, such as Buttons, with its own heading. */
export interface GallerySection {
  /** The section's id, also its link's target in the gallery's contents. */
  id: string;
  title: string;
  /**
   * Draws the section's specimens; called once, when the gallery first
   * opens. A specimen that opens over the window (a dialog) hands
   * `onHide` what closes it, which runs each time the gallery hides.
   */
  draw(onHide: (close: () => void) => void): HTMLElement[];
}

/**
 * One component in one state, with words under it saying which: "Primary",
 * "Disabled", "Mixed".
 */
export function specimen(caption: string, ...parts: Node[]): HTMLElement {
  return el(
    'figure',
    { className: 'gallery-specimen' },
    el('div', { className: 'gallery-sample' }, ...parts),
    el('figcaption', { textContent: caption }),
  );
}

/** A row of specimens under a small label, such as "Small". */
export function specimenRow(
  label: string,
  ...specimens: HTMLElement[]
): HTMLElement {
  return el(
    'div',
    { className: 'gallery-row' },
    el('h3', { className: 'gallery-row-label', textContent: label }),
    el('div', { className: 'gallery-specimens' }, ...specimens),
  );
}
