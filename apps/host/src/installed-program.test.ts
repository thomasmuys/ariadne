import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { programVersion, versionIn } from './installed-program.ts';

describe('versionIn', () => {
  it('finds the version in what each tool prints', () => {
    expect(versionIn('2.1.341 (Claude Code)\n')).toBe('2.1.341');
    expect(versionIn('codex-cli 0.175.0')).toBe('0.175.0');
    expect(versionIn('0.73.0-preview.2\n')).toBe('0.73.0-preview.2');
    expect(versionIn('agy 1.5')).toBe('1.5');
  });

  it('finds none in output without one', () => {
    expect(versionIn('')).toBeUndefined();
    expect(versionIn('error: unknown option')).toBeUndefined();
  });

  it('reads only the start of a long output', () => {
    expect(versionIn(`${'x'.repeat(5_000)} 1.2.3`)).toBeUndefined();
  });
});

describe.skipIf(process.platform === 'win32')('programVersion', () => {
  const dir = mkdtempSync(join(tmpdir(), 'program-version-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  function standIn(name: string, script: string): string {
    const path = join(dir, name);
    writeFileSync(path, `#!/bin/sh\n${script}\n`);
    chmodSync(path, 0o755);
    return path;
  }

  it('asks the program with --version after its own arguments', async () => {
    const path = standIn(
      'tool',
      `[ "$*" = "script.js --version" ] && echo "tool 4.5.6" || exit 2`,
    );
    expect(await programVersion(path, ['script.js'], {})).toBe('4.5.6');
  });

  it('says nothing for a program that is missing or fails', async () => {
    expect(
      await programVersion(join(dir, 'no-such-tool'), [], {}),
    ).toBeUndefined();
    expect(
      await programVersion(standIn('broken', 'exit 1'), [], {}),
    ).toBeUndefined();
  });
});
