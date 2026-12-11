// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { createTipCard } from './tip-card.ts';

describe('the tip card', () => {
  it('gives the keyboard back where it was, or somewhere sensible once that is gone', () => {
    const fallback = document.createElement('button');
    const from = document.createElement('button');
    const card = createTipCard({ fallbackFocus: () => fallback });
    document.body.replaceChildren(from, fallback, card.element);
    const gotIt = () =>
      card.element.querySelector<HTMLButtonElement>(
        '.tip-actions button:last-child',
      )!;

    card.show({ text: 'A tip.', learnMore: () => {} });
    from.focus();
    gotIt().focus();
    gotIt().click();
    expect(document.activeElement).toBe(from);

    card.show({ text: 'A tip.', learnMore: () => {} });
    from.focus();
    gotIt().focus();
    from.hidden = true;
    card.hide();
    expect(document.activeElement).toBe(fallback);
  });
});
