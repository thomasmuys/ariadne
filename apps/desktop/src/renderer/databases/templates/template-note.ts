import type { Page } from '@ariadne/contracts';
import { el } from '../../dom.ts';

/**
 * A line over a row template's properties (#914) that says whose template
 * it is, so it doesn't read as a row of the database.
 */
export function createTemplateNote(before: HTMLElement): {
  show(page: Page | undefined, database: Page | undefined): void;
} {
  const note = el('p', { className: 'row-template-note', hidden: true });
  before.before(note);
  return {
    show(page, database) {
      note.hidden = !(page?.isTemplate && database);
      if (note.hidden || !database) return;
      note.textContent = `A row template of ${database.title || 'Untitled'}: rows started from it under New get its properties and text.`;
    },
  };
}
