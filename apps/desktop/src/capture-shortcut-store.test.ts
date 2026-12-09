import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CaptureShortcutStore } from './capture-shortcut-store.ts';

const dirs: string[] = [];
function file(): string {
  const dir = mkdtempSync(join(tmpdir(), 'capture-shortcut-'));
  dirs.push(dir);
  return join(dir, 'nested', 'quick-capture.json');
}
afterEach(() => {
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

describe('CaptureShortcutStore', () => {
  it('has no choice until one is saved', () => {
    expect(new CaptureShortcutStore(file()).get()).toBeUndefined();
  });

  it('keeps a shortcut and "off" across instances', () => {
    const path = file();
    new CaptureShortcutStore(path).set('Control+Alt+K');
    expect(new CaptureShortcutStore(path).get()).toBe('Control+Alt+K');
    new CaptureShortcutStore(path).set(null);
    expect(new CaptureShortcutStore(path).get()).toBeNull();
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({
      accelerator: null,
    });
  });

  it('ignores a broken or tampered file', () => {
    const path = file();
    const store = new CaptureShortcutStore(path);
    store.set('Control+Alt+K');
    for (const text of [
      '{',
      '[]',
      '{"accelerator":"Shift+A"}',
      'x'.repeat(2000),
    ]) {
      writeFileSync(path, text);
      expect(store.get(), text.slice(0, 20)).toBeUndefined();
    }
  });

  it('refuses to save an invalid shortcut', () => {
    expect(() => new CaptureShortcutStore(file()).set('A')).toThrow();
  });
});
