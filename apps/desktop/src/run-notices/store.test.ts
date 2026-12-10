import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { RunNoticeStore } from './store.ts';

const folders: string[] = [];

function file(): string {
  const folder = mkdtempSync(join(tmpdir(), 'run-notices-'));
  folders.push(folder);
  return join(folder, 'settings', 'run-notices.json');
}

afterEach(() => {
  for (const folder of folders.splice(0))
    rmSync(folder, { recursive: true, force: true });
});

describe('RunNoticeStore', () => {
  it('is on until the user turns it off', () => {
    expect(new RunNoticeStore(file()).get()).toBe(true);
  });

  it('keeps the choice', () => {
    const path = file();
    new RunNoticeStore(path).set(false);
    expect(new RunNoticeStore(path).get()).toBe(false);
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ enabled: false });
    new RunNoticeStore(path).set(true);
    expect(new RunNoticeStore(path).get()).toBe(true);
  });

  it('reads a broken file as on', () => {
    const path = file();
    new RunNoticeStore(path).set(false);
    writeFileSync(path, '{not json');
    expect(new RunNoticeStore(path).get()).toBe(true);
  });
});
