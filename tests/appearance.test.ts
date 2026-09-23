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
import { createAppearanceOperations } from '../src/service/appearance.ts';
import {
  AppearanceValidationError,
  appearanceWriteResultSchema,
  defaultAppearance,
  invalidAppearance,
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
        try {
          operations.write(value);
          throw new Error('Expected appearance validation to reject');
        } catch (error) {
          expect(error).toBeInstanceOf(AppearanceValidationError);
          if (error instanceof AppearanceValidationError) {
            expect(error.fieldErrors.length).toBeGreaterThan(0);
            expect(JSON.stringify(error.fieldErrors)).not.toContain('tiny');
          }
        }
        expect(readdirSync(root)).toEqual([]);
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

it('returns a strict structured invalid appearance IPC result', () => {
  const invalid = invalidAppearance({
    version: 1,
    density: 'secret-density',
    textSize: 'standard',
    extra: 'C:/private',
  });
  if (!invalid) throw new Error('Expected invalid appearance');
  expect(invalid.status).toBe('invalid');
  expect(
    invalid.fieldErrors.some(
      (issue) => issue.path === 'density' && issue.code === 'format',
    ),
  ).toBe(true);
  expect(JSON.stringify(invalid)).not.toMatch(/secret-density|private/);
  expect(appearanceWriteResultSchema.safeParse(invalid).success).toBe(true);
  expect(appearanceWriteResultSchema.safeParse(undefined).success).toBe(true);
  expect(
    appearanceWriteResultSchema.safeParse({ status: 'saved', extra: true })
      .success,
  ).toBe(false);
});
