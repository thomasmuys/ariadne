import { describe, expect, it } from 'vitest';
import {
  connectionEnv,
  signInCommand,
  signInFolderEnv,
  signOutArgs,
} from './sign-in-folder.ts';

describe('signInFolderEnv', () => {
  it('points the tool at the folder and leaves out what could point elsewhere', () => {
    expect(signInFolderEnv('gemini', '/data/connections/gemini-1')).toEqual({
      CLAUDE_CODE_OAUTH_TOKEN: undefined,
      CLAUDE_CONFIG_DIR: undefined,
      CLAUDE_SECURESTORAGE_CONFIG_DIR: undefined,
      CODEX_HOME: undefined,
      GEMINI_CLI_HOME: '/data/connections/gemini-1',
      GEMINI_FORCE_ENCRYPTED_FILE_STORAGE: undefined,
    });
  });
});

describe('connectionEnv', () => {
  const work = {
    id: 'codex-0a1b2c3d' as const,
    harness: 'codex' as const,
    name: 'Work',
    folder: '/w',
    own: false,
  };
  const find = (id: string) => (id === work.id ? work : undefined);

  it('sets nothing on a default connection, and nothing at all once removed', () => {
    expect(connectionEnv({ find }, null)).toEqual({});
    expect(connectionEnv({ find }, 'codex')).toEqual({});
    expect(connectionEnv({ find }, work.id)?.['CODEX_HOME']).toBe('/w');
    expect(connectionEnv({ find }, 'codex-ffffffff')).toBeUndefined();
  });
});

describe('sign-in commands', () => {
  it('quotes the folder for a POSIX shell and for PowerShell', () => {
    expect(signInCommand('claude', "/Users/ada/it's work", 'darwin')).toBe(
      `CLAUDE_CONFIG_DIR='/Users/ada/it'\\''s work' claude auth login`,
    );
    expect(signInCommand('codex', "C:\\Users\\ada\\it's work", 'win32')).toBe(
      `$env:CODEX_HOME='C:\\Users\\ada\\it''s work'; codex login; Remove-Item Env:CODEX_HOME`,
    );
    expect(signInCommand('gemini', '/g', 'linux')).toBe(
      `GEMINI_CLI_HOME='/g' gemini`,
    );
  });

  it('signs Claude Code and Codex out; Gemini CLI has no command for it', () => {
    expect(signOutArgs('claude')).toEqual(['claude', 'auth', 'logout']);
    expect(signOutArgs('codex')).toEqual(['codex', 'logout']);
    expect(signOutArgs('gemini')).toBeUndefined();
  });
});
