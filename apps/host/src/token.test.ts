import { HostToken } from '@ariadne/contracts';
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createHostToken,
  readConnectionFile,
  removeConnectionFile,
  tokensMatch,
  writeConnectionFile,
} from './token.ts';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ariadne-token-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

describe('host token', () => {
  it('creates distinct tokens that satisfy the contract', () => {
    const a = createHostToken();
    expect(HostToken.safeParse(a).success).toBe(true);
    expect(createHostToken()).not.toBe(a);
  });

  it('matches only the exact token', () => {
    const token = createHostToken();
    expect(tokensMatch(token, token)).toBe(true);
    expect(tokensMatch(undefined, token)).toBe(false);
    expect(tokensMatch(token.slice(1), token)).toBe(false);
    expect(tokensMatch(createHostToken(), token)).toBe(false);
  });

  it('writes the connection file readable by the owner only', () => {
    const path = join(dir, 'data', 'host.json');
    const info = { url: 'ws://127.0.0.1:1', token: createHostToken(), pid: 1 };
    writeConnectionFile(path, info);
    expect(readConnectionFile(path)).toEqual(info);
    if (process.platform !== 'win32') {
      expect(statSync(path).mode & 0o777).toBe(0o600);
    }
  });

  it('removes the connection file only for its own token', () => {
    const path = join(dir, 'host.json');
    const mine = createHostToken();
    writeConnectionFile(path, { url: 'ws://127.0.0.1:1', token: mine, pid: 1 });
    removeConnectionFile(path, createHostToken());
    expect(existsSync(path)).toBe(true);
    removeConnectionFile(path, mine);
    expect(existsSync(path)).toBe(false);
  });
});
