import {
  Details,
  DetailsContent,
  DetailsSummary,
} from '@tiptap/extension-details';

/**
 * A toggle: a summary line with an arrow that folds the blocks under it.
 * Folding is a view setting, not an edit, so it is not saved in the page and
 * every toggle starts folded.
 */
export const Toggle = [
  Details.configure({
    persist: false,
    HTMLAttributes: { class: 'toggle' },
    renderToggleButton: ({ element, isOpen }) => {
      element.className = 'toggle-button';
      element.setAttribute('aria-expanded', String(isOpen));
      element.setAttribute('aria-label', isOpen ? 'Fold' : 'Unfold');
    },
  }),
  DetailsSummary,
  DetailsContent,
];
