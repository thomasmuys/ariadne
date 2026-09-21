import { describe, expect, it } from 'vitest';
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
  mkdirSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AppearanceStore } from '../src/desktop/appearance-store.ts';
import { createAppearanceOperations } from '../src/service/index.ts';
import {
  defaultAppearance,
  isAppearancePreferences,
} from '../src/contracts/index.ts';

function profile(run: (root: string) => void) {
  const root = mkdtempSync(join(tmpdir(), 'ariadne-appearance-'));
  try {
    run(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
describe('appearance persistence', () => {
  it('defaults without writing and survives a fresh store instance', () => {
    profile((root) => {
      const operations = createAppearanceOperations(new AppearanceStore(root));
      expect(operations.read()).toEqual(defaultAppearance);
      expect(readdirSync(root)).toEqual([]);
      const value = {
        ...defaultAppearance,
        density: 'compact' as const,
        textSize: 'extra-large' as const,
      };
      operations.write(value);
      expect(new AppearanceStore(root).read()).toEqual(value);
      expect(readdirSync(root)).toEqual(['appearance.json']);
    });
  });
  it.each(['{broken', '{"version":2,"density":"compact","textSize":"large"}'])(
    'preserves unsupported original through deliberate reset: %s',
    (source) => {
      profile((root) => {
        writeFileSync(join(root, 'appearance.json'), source);
        const store = new AppearanceStore(root);
        expect(() => store.read()).toThrow();
        expect(readFileSync(join(root, 'appearance.json'), 'utf8')).toBe(
          source,
        );
        store.write(defaultAppearance);
        expect(store.read()).toEqual(defaultAppearance);
        const recovery = readdirSync(root).find((name) =>
          name.endsWith('.recovery'),
        );
        expect(recovery).toBeDefined();
        expect(readFileSync(join(root, recovery ?? ''), 'utf8')).toBe(source);
      });
    },
  );
  it('rejects malformed payloads and reports inaccessible destinations', () => {
    profile((root) => {
      const operations = createAppearanceOperations(new AppearanceStore(root));
      for (const value of [
        null,
        {},
        { ...defaultAppearance, textSize: 'tiny' },
        { ...defaultAppearance, extra: true },
      ]) {
        expect(isAppearancePreferences(value)).toBe(false);
        expect(() => {
          operations.write(value);
        }).toThrow();
      }
      mkdirSync(join(root, 'appearance.json'));
      expect(() => operations.read()).toThrow();
      expect(() => {
        operations.write(defaultAppearance);
      }).toThrow();
      expect(readdirSync(root)).toEqual(['appearance.json']);
    });
  });
});
