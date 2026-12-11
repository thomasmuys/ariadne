import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { isThemeSource, windowBackground } from './theme.ts';
import { DEFAULT_THEME, themeColours } from './theme-palette.ts';
import { ThemeStore } from './theme-store.ts';

const dirs: string[] = [];
function file(): string {
  const dir = mkdtempSync(join(tmpdir(), 'theme-'));
  dirs.push(dir);
  return join(dir, 'nested', 'theme.json');
}
afterEach(() => {
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

describe('ThemeStore', () => {
  it('follows the system until a theme is chosen', () => {
    expect(new ThemeStore(file()).get()).toBe('system');
  });

  it('keeps the choice across instances', () => {
    const path = file();
    new ThemeStore(path).set('dark');
    expect(new ThemeStore(path).get()).toBe('dark');
    new ThemeStore(path).set('light');
    expect(new ThemeStore(path).get()).toBe('light');
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ theme: 'light' });
  });

  it('falls back to the system for a damaged or unknown file', () => {
    const path = file();
    new ThemeStore(path).set('dark');
    for (const text of ['{', 'null', '{"theme":"neon"}', 'x'.repeat(2000)]) {
      writeFileSync(path, text);
      expect(new ThemeStore(path).get()).toBe('system');
    }
  });

  it('refuses anything but a theme', () => {
    expect(() => new ThemeStore(file()).set('neon' as never)).toThrow();
  });
});

describe('isThemeSource', () => {
  it('accepts the three choices only', () => {
    expect(['system', 'light', 'dark'].every(isThemeSource)).toBe(true);
    expect([undefined, null, 'Dark', 1, {}].some(isThemeSource)).toBe(false);
  });
});

describe('windowBackground', () => {
  // The window paints this before the stylesheet: it must match the roles.
  it('matches the chrome and surface of each theme', () => {
    for (const scheme of ['light', 'dark'] as const) {
      const colours = themeColours(DEFAULT_THEME, scheme);
      const dark = scheme === 'dark';
      expect(windowBackground('main', dark)).toBe(colours.chrome);
      expect(windowBackground('capture', dark)).toBe(colours.surface);
    }
    expect(windowBackground('main', true)).not.toBe(
      windowBackground('main', false),
    );
  });
});
