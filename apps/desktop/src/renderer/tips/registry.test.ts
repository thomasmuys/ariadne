import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildGuide } from '../../help/build-guide.ts';
import { TIPS, tipText } from './registry.ts';

describe('the tips', () => {
  it('have ids of their own and learn by something other than what shows them', () => {
    const ids = TIPS.map((tip) => tip.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const tip of TIPS) expect(tip.learnedBy).not.toBe(tip.when.action);
  });

  it('each link to a guide page and heading that exist', async () => {
    const guide = await buildGuide(
      join(import.meta.dirname, '../../../../../guide'),
    );
    for (const { guide: target, id } of TIPS) {
      const page = guide.pages.find((entry) => entry.path === target.page);
      expect(page, id).toBeDefined();
      if (target.anchor) {
        expect(JSON.stringify(page?.blocks), id).toContain(
          `"id":"${target.anchor}"`,
        );
      }
    }
  });

  it('write keys the way this computer shows them', () => {
    const search = TIPS.find((tip) => tip.id === 'search-key')!;
    expect(tipText(search, (letter) => `Ctrl+${letter.toUpperCase()}`)).toBe(
      'Press Ctrl+K and type a few letters to open any page, task or command.',
    );
    expect(tipText(search, (letter) => `⌘${letter.toUpperCase()}`)).toContain(
      '⌘K',
    );
  });
});
