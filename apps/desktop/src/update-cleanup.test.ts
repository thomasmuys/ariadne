import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  removeOldUpdateToken,
  removeUpdaterLeftovers,
} from './update-cleanup.ts';

let userData: string;
beforeEach(() => {
  userData = mkdtempSync(join(tmpdir(), 'ariadne-update-cleanup-'));
});
afterEach(() => {
  rmSync(userData, { recursive: true, force: true });
});

describe('removeOldUpdateToken', () => {
  it('deletes a token an older build saved, and only that', () => {
    writeFileSync(join(userData, 'update-token'), 'encrypted');
    writeFileSync(join(userData, 'last-version'), '0.1.212');
    removeOldUpdateToken(userData);
    expect(existsSync(join(userData, 'update-token'))).toBe(false);
    expect(existsSync(join(userData, 'last-version'))).toBe(true);
  });

  it('does nothing on an install that never had one', () => {
    expect(() => removeOldUpdateToken(userData)).not.toThrow();
  });
});

describe('removeUpdaterLeftovers', () => {
  it('removes cut-off downloads and keeps what partial downloads start from', () => {
    const pending = join(userData, 'pending');
    mkdirSync(pending);
    for (const name of [
      'installer.exe',
      'current.blockmap',
      'Ariadne-Setup-0.1.432.exe.blockmap',
    ]) {
      writeFileSync(join(userData, name), 'x');
    }
    writeFileSync(join(pending, 'temp-Ariadne-Setup-0.1.433.exe'), 'x');
    writeFileSync(join(pending, '1-temp-Ariadne-Setup-0.1.433.exe'), 'x');
    writeFileSync(join(pending, 'update-info.json'), '{}');
    removeUpdaterLeftovers(userData);
    expect(readdirSync(userData).sort()).toEqual([
      'Ariadne-Setup-0.1.432.exe.blockmap',
      'current.blockmap',
      'installer.exe',
      'pending',
    ]);
    expect(readdirSync(pending)).toEqual(['update-info.json']);
  });
});
