import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Every menu highlights the item the keys are on with one rule in base.css,
// keyed on the role, so a new menu can't miss it (docs/design.md, Menu).
const DIR = import.meta.dirname;
const sheets = readdirSync(DIR).filter((name) => name.endsWith('.css'));
const read = (name: string) => readFileSync(join(DIR, name), 'utf8');
// Look like menu items but aren't in a `role="menu"`: a property's choices
// are a listbox, its actions buttons in a dialog.
const NOT_MENUS = [
  'row-properties.css: .choice-menu-item:hover',
  'row-properties.css: .property-menu-item:focus-visible',
];

/** Each rule's selector and body in `css`, comments taken out. */
function rules(css: string): { selector: string; body: string }[] {
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, '');
  return [...plain.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(
    ([, selector = '', body = '']) => ({ selector: selector.trim(), body }),
  );
}

describe('menu highlight', () => {
  it('has one rule in base.css, keyed on the menu role', () => {
    const found = rules(read('base.css')).filter(
      ({ selector, body }) =>
        /\[role='menu'\][^,]*menuitem/.test(selector) &&
        /:focus\b/.test(selector) &&
        body.includes('var(--selected)'),
    );
    expect(found).toHaveLength(1);
  });

  it('is not restyled menu by menu in other sheets', () => {
    // A rule that paints a menu item when focused or pointed at, other than
    // the shared ones in base.css. motion.css only names menu items to keep
    // them out of the colour easing.
    const others = sheets
      .filter((name) => !['base.css', 'motion.css'].includes(name))
      .flatMap((name) =>
        rules(read(name))
          .filter(
            ({ selector, body }) =>
              /(menuitem|menu-item)[^,]*:(focus|hover)/.test(selector) &&
              body.includes('background'),
          )
          .map(({ selector }) => `${name}: ${selector}`),
      )
      .filter((rule) => !NOT_MENUS.includes(rule));
    expect(others).toEqual([]);
  });
});

describe('menu keys', () => {
  // The app menu's keys were drawn 14 px wide and showed only "Ctrl" (#987).
  // A menu's key column keeps its whole width and stays on one line; a
  // narrow window shortens the label instead.
  const keyRules = sheets.flatMap((name) =>
    rules(read(name))
      .filter(({ selector }) => /menu[^,{]*\bkbd\b/.test(selector))
      .map((rule) => ({ ...rule, name })),
  );

  it('are styled somewhere', () => {
    expect(keyRules.map(({ name }) => name)).toContain('title-bar.css');
  });

  it('are never cut off', () => {
    for (const { name, selector, body } of keyRules) {
      const where = `${name}: ${selector}`;
      expect(body, where).not.toMatch(/(^|[\s;])(max-)?width\s*:/);
      expect(body, where).not.toMatch(/overflow\s*:\s*hidden/);
      expect(body, where).toMatch(/flex\s*:\s*none/);
      expect(body, where).toMatch(/white-space\s*:\s*nowrap/);
    }
  });

  it('leave the label to give way', () => {
    const label = rules(read('title-bar.css')).find(
      ({ selector }) => selector === '.app-menu-label',
    );
    expect(label?.body).toMatch(/min-width\s*:\s*0/);
    expect(label?.body).toMatch(/overflow\s*:\s*hidden/);
    expect(label?.body).toMatch(/text-overflow\s*:\s*ellipsis/);
  });
});
