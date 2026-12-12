import { readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Motion takes its time only from the tokens (docs/design.md, Motion), which
// are 0 with reduced motion, so no sheet can bring back movement the system
// asked to turn off. A raw time is allowed only where it isn't movement.
const ALLOWED: [file: string, fragment: string][] = [
  // A card's fields wait for the pointer to rest before opening (a delay).
  ['task-fields.css', ' 0s 250ms'],
  // A found setting's glow, turned off by its own reduced-motion rule.
  ['settings.css', 'settings-found 1.6s'],
  // A message found by search glows the same way, with the same rule.
  ['conversations.css', 'chat-found 1.6s'],
  // The editor's caret blinks as the system's does.
  ['editor-core.css', 'prosemirror-cursor-blink 1.1s'],
];

const DIR = import.meta.dirname;
const MOTION = /\b(?:transition|animation)(?:-duration|-delay)?\s*:([^;]*);/g;
const TIME = /(?<![\w-])\d*\.?\d+m?s\b/g;

/** Each transition or animation in `css` that names a time of its own. */
function rawTimes(file: string, css: string): string[] {
  const found: string[] = [];
  for (const [, value = ''] of css.matchAll(MOTION)) {
    for (const part of value.split(',')) {
      const times = part.match(TIME) ?? [];
      if (times.every((time) => Number.parseFloat(time) === 0)) continue;
      const text = part.replace(/\s+/g, ' ').trim();
      const allowed = ALLOWED.some(
        ([name, fragment]) => name === file && text.includes(fragment),
      );
      if (!allowed) found.push(`${file}: ${text}`);
    }
  }
  return found;
}

describe('motion', () => {
  it('times every transition and animation with the motion tokens', () => {
    const sheets = readdirSync(DIR).filter((name) => name.endsWith('.css'));
    sheets.push('../theme.css', '../capture.css');
    const found = sheets.flatMap((name) =>
      rawTimes(basename(name), readFileSync(join(DIR, name), 'utf8')),
    );
    expect(found).toEqual([]);
  });

  it('turns the tokens off when the system asks for reduced motion', () => {
    const theme = readFileSync(join(DIR, '../theme.css'), 'utf8');
    const reduced =
      /@media \(prefers-reduced-motion: reduce\) \{\s*:root \{([^}]*)\}/.exec(
        theme,
      )?.[1] ?? '';
    expect(reduced).toMatch(/--duration-fast:\s*0ms/);
    expect(reduced).toMatch(/--duration:\s*0ms/);
  });

  it('finds a raw time', () => {
    expect(rawTimes('a.css', '.a { transition: opacity 0.2s ease; }')).toEqual([
      'a.css: opacity 0.2s ease',
    ]);
    expect(
      rawTimes('a.css', '.a { transition: opacity var(--duration) 0s; }'),
    ).toEqual([]);
  });
});
