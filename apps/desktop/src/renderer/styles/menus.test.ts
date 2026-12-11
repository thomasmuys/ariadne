import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Every menu highlights the item the keys are on with one rule in base.css,
// keyed on the role, so a new menu can't miss it (docs/design.md, Menu).
const DIR = import.meta.dirname;
const sheets = readdirSync(DIR).filter((name) => name.endsWith('.css'));
const read = (name: string) => readFileSync(join(DIR, name), 'utf8');

describe('menu highlight', () => {
  it('has one rule in base.css for the item the keys are on', () => {
    expect(read('base.css')).toContain(
      "[role='menu'] :is([role='menuitem'], [role='menuitemradio']):focus {",
    );
  });

  it('is not restyled menu by menu in other sheets', () => {
    // motion.css only keeps menu items out of the colour easing.
    const others = sheets.filter(
      (name) =>
        !['base.css', 'motion.css'].includes(name) &&
        /role=['"]?menuitem/.test(read(name)),
    );
    expect(others).toEqual([]);
  });
});
