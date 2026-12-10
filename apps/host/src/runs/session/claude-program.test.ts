import { describe, expect, it } from 'vitest';
import { claudeCandidates, findClaude } from './claude-program.ts';

describe('claudeCandidates', () => {
  it('looks on PATH, then where installers put Claude Code on Windows', () => {
    const list = claudeCandidates({
      platform: 'win32',
      home: 'C:\\Users\\thomas',
      env: {
        Path: 'C:\\Windows;"C:\\Tools";relative\\bin;',
        APPDATA: 'C:\\Users\\thomas\\AppData\\Roaming',
        LOCALAPPDATA: 'C:\\Users\\thomas\\AppData\\Local',
      },
    });
    expect(list).toEqual([
      'C:\\Windows\\claude.exe',
      'C:\\Tools\\claude.exe',
      'C:\\Users\\thomas\\.local\\bin\\claude.exe',
      'C:\\Users\\thomas\\AppData\\Roaming\\npm\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe',
      'C:\\Users\\thomas\\AppData\\Local\\Microsoft\\WinGet\\Links\\claude.exe',
    ]);
  });

  it('adds the usual folders a macOS app does not get on its PATH', () => {
    const list = claudeCandidates({
      platform: 'darwin',
      home: '/Users/thomas',
      env: { PATH: '/usr/bin:/bin' },
    });
    expect(list).toEqual([
      '/usr/bin/claude',
      '/bin/claude',
      '/Users/thomas/.local/bin/claude',
      '/Users/thomas/.claude/local/claude',
      '/opt/homebrew/bin/claude',
      '/usr/local/bin/claude',
    ]);
  });
});

describe('findClaude', () => {
  const base = {
    platform: 'linux' as const,
    home: '/home/me',
    env: { PATH: '/usr/bin' },
  };

  it('prefers an installed Claude Code over the SDK’s own', async () => {
    const found = await findClaude({
      ...base,
      runnable: (path) =>
        Promise.resolve(path === '/home/me/.local/bin/claude'),
      sdkOwn: () => '/sdk/claude',
    });
    expect(found).toBe('/home/me/.local/bin/claude');
  });

  it('falls back to the SDK’s own, and to nothing', async () => {
    const none = { ...base, runnable: () => Promise.resolve(false) };
    expect(await findClaude({ ...none, sdkOwn: () => '/sdk/claude' })).toBe(
      '/sdk/claude',
    );
    expect(await findClaude({ ...none, sdkOwn: () => undefined })).toBe(
      undefined,
    );
  });
});
