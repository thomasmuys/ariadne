import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { removeOldUpdateToken } from './update-cleanup.ts';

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
