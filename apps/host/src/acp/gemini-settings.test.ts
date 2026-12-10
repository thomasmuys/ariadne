import { describe, expect, it } from 'vitest';
import {
  authOf,
  settingsFiles,
  signInWords,
  withoutComments,
} from './gemini-settings.ts';

describe('withoutComments', () => {
  it('takes out comments and keeps strings as they are', () => {
    const text =
      '{\n  // a comment\n  "url": "https://x/*y*/", /* block */ "q": "a\\"//b"\n}';
    expect(JSON.parse(withoutComments(text))).toEqual({
      url: 'https://x/*y*/',
      q: 'a"//b',
    });
  });

  it('ends on unclosed comments and strings', () => {
    expect(withoutComments('{"a": 1} /* open')).toBe('{"a": 1} ');
    expect(withoutComments('{"a')).toBe('{"a');
    expect(withoutComments('"\\')).toBe('"\\');
  });
});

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
