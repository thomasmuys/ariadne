import { HostToken } from '@ariadne/contracts';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createHostToken, tokensMatch, writeTokenFile } from './token.ts';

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

  it('writes the token file readable by the owner only', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ariadne-token-'));
    try {
      const path = join(dir, 'data', 'host.token');
      const token = createHostToken();
      writeTokenFile(path, token);
      expect(readFileSync(path, 'utf8')).toBe(token);
      if (process.platform !== 'win32') {
        expect(statSync(path).mode & 0o777).toBe(0o600);
      }
    } finally {
      rmSync(dir, {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 100,
      });
    }
  });
});
