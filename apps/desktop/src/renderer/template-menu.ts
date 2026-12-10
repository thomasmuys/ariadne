import {
  STARTER_TEMPLATES,
  type Page,
  type TemplateRef,
} from '@ariadne/contracts';
import type { MenuChoice } from './menu-button.ts';

/** One entry in the New page menu. `template` is absent for an empty page. */
export interface TemplateChoice extends MenuChoice {
  template?: TemplateRef;
}

/**
 * What the New page menu offers: an empty page, the user's own templates by
 * title, then the starters.
 */
export function templateChoices(pages: readonly Page[]): TemplateChoice[] {
  const own = pages
    .filter((page) => page.isTemplate)
    .sort((a, b) =>
      (a.title || 'Untitled').localeCompare(b.title || 'Untitled'),
    )
    .map((page): TemplateChoice => ({
      label: page.title || 'Untitled',
      template: { kind: 'page', id: page.id },
    }));
  const starters = STARTER_TEMPLATES.map((starter): TemplateChoice => ({
    label: starter.title,
    template: { kind: 'starter', id: starter.id },
  }));
  if (own[0]) own[0] = { ...own[0], group: 'Your templates' };
  if (starters[0]) starters[0] = { ...starters[0], group: 'Starters' };
  return [{ label: 'Empty page' }, ...own, ...starters];
}
