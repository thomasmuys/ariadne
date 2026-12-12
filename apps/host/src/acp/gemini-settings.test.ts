import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  authOf,
  geminiRunEnv,
  settingsFiles,
  signInWords,
  withAgentsFile,
} from './gemini-settings.ts';

describe('authOf', () => {
  it('reads the selected and enforced sign-in', () => {
    expect(
      authOf(
        '{"security":{"auth":{"selectedType":"oauth-personal","enforcedType":"vertex-ai"}}}',
      ),
    ).toEqual({ selected: 'oauth-personal', enforced: 'vertex-ai' });
  });

  it('reads the older top-level setting and ignores what it cannot read', () => {
    expect(authOf('{"selectedAuthType":"gemini-api-key"}')).toMatchObject({
      selected: 'gemini-api-key',
    });
    expect(authOf('not json')).toEqual({});
    expect(authOf('[1]')).toEqual({ selected: undefined, enforced: undefined });
    expect(authOf('{"security":{"auth":"x"}}')).toMatchObject({
      selected: undefined,
    });
  });
});

describe('signInWords', () => {
  it('lets a Google sign-in through and refuses the rest', () => {
    expect(signInWords('oauth-personal', undefined)).toBeUndefined();
    expect(signInWords(undefined, undefined)).toContain('not signed in');
    expect(signInWords('gemini-api-key', undefined)).toContain('API key');
    // An enforced type wins over the selected one.
    expect(signInWords('oauth-personal', 'vertex-ai')).toContain('vertex-ai');
  });
});

describe('settingsFiles', () => {
  it('lists the files lowest precedence first, system settings last', () => {
    expect(settingsFiles('/work', '/home/me', 'linux', {})).toEqual([
      '/etc/gemini-cli/system-defaults.json',
      '/home/me/.gemini/settings.json',
      '/work/.gemini/settings.json',
      '/etc/gemini-cli/settings.json',
    ]);
    expect(
      settingsFiles('/work', '/home/me', 'linux', {
        GEMINI_CLI_SYSTEM_SETTINGS_PATH: '/x/s.json',
      }).at(-1),
    ).toBe('/x/s.json');
  });
});

describe('withAgentsFile', () => {
  it('adds AGENTS.md after the context files the defaults name, keeping the rest', () => {
    expect(withAgentsFile(undefined)).toEqual({
      context: { fileName: ['GEMINI.md', 'AGENTS.md'] },
    });
    expect(
      withAgentsFile({
        general: { vimMode: true },
        context: { fileName: 'CONTEXT.md', importFormat: 'tree' },
      }),
    ).toEqual({
      general: { vimMode: true },
      context: { fileName: ['CONTEXT.md', 'AGENTS.md'], importFormat: 'tree' },
    });
    const has = { context: { fileName: ['AGENTS.md'] } };
    expect(withAgentsFile(has)).toEqual(has);
  });
});

describe('geminiRunEnv', () => {
  it('points Gemini CLI at defaults of Ariadne’s own, built on the user’s', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'ariadne-gemini-test-'));
    try {
      const own = join(folder, 'mine.json');
      writeFileSync(own, '{ // the user’s\n "ui": { "theme": "Dark" } }');
      const env = await geminiRunEnv(
        { GEMINI_CLI_SYSTEM_DEFAULTS_PATH: own },
        { folder: () => Promise.resolve(folder) },
      );
      const path = env['GEMINI_CLI_SYSTEM_DEFAULTS_PATH'] ?? '';
      expect(path.startsWith(folder)).toBe(true);
      expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({
        ui: { theme: 'Dark' },
        context: { fileName: ['GEMINI.md', 'AGENTS.md'] },
      });
      // The user's own file is left as it was.
      expect(readFileSync(own, 'utf8')).toContain('the user’s');
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it('starts without AGENTS.md when its folder can’t be written', async () => {
    const env = await geminiRunEnv(
      {},
      { folder: () => Promise.resolve('/nonexistent/ariadne-gemini') },
    );
    expect(env).toEqual({});
  });
});
