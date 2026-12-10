import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { isLinkTarget, LinkTargetStore } from './link-target.ts';

const dirs: string[] = [];
function file(): string {
  const dir = mkdtempSync(join(tmpdir(), 'link-target-'));
  dirs.push(dir);
  return join(dir, 'nested', 'browser-links.json');
}
afterEach(() => {
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

describe('LinkTargetStore', () => {
  it('opens links in Ariadne until the user chooses otherwise', () => {
    expect(new LinkTargetStore(file()).get()).toBe('ariadne');
  });

  it('keeps the choice across instances', () => {
    const path = file();
    new LinkTargetStore(path).set('system');
    expect(new LinkTargetStore(path).get()).toBe('system');
    new LinkTargetStore(path).set('ariadne');
    expect(new LinkTargetStore(path).get()).toBe('ariadne');
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({
      target: 'ariadne',
    });
  });

  it('answers from memory once read, and a choice counts at once', () => {
    const path = file();
    new LinkTargetStore(path).set('ariadne');
    const store = new LinkTargetStore(path);
    expect(store.get()).toBe('ariadne');
    writeFileSync(path, '{"target":"system"}');
    expect(store.get()).toBe('ariadne');
    store.set('system');
    expect(store.get()).toBe('system');
  });

  it('falls back to Ariadne for a damaged or unknown file', () => {
    const path = file();
    new LinkTargetStore(path).set('system');
    for (const text of ['{', 'null', '{"target":"edge"}', 'x'.repeat(2000)]) {
      writeFileSync(path, text);
      expect(new LinkTargetStore(path).get()).toBe('ariadne');
    }
  });
});

describe('isLinkTarget', () => {
  it('takes only the two choices', () => {
    expect(isLinkTarget('ariadne')).toBe(true);
    expect(isLinkTarget('system')).toBe(true);
    for (const value of ['', 'System', null, undefined, 1, {}]) {
      expect(isLinkTarget(value)).toBe(false);
    }
  });
});
