import { describe, expect, it } from 'vitest';
import {
  antigravityProblemIn,
  antigravitySettingsFiles,
} from './antigravity-settings.ts';

const cli = (text: string | undefined) => [{ name: 'settings.json', text }];
const shared = (text: string | undefined) => ({ name: 'config.json', text });

describe('antigravityProblemIn', () => {
  it('accepts the Google account: no settings, or none about sign-in', () => {
    expect(
      antigravityProblemIn(cli(undefined), shared(undefined)),
    ).toBeUndefined();
    expect(
      antigravityProblemIn(
        cli('{"agentMode": "", "modelProvider": ""}'),
        shared('{"userSettings":{"enableAdc":false}}'),
      ),
    ).toBeUndefined();
  });

  it('refuses a Gemini API key or any other model provider', () => {
    expect(
      antigravityProblemIn(
        cli('{\n // key\n "modelProvider": "gemini"\n}'),
        shared(undefined),
      ),
    ).toContain('a Gemini API key');
    expect(
      antigravityProblemIn(
        cli(`{"modelProvider": "${'x'.repeat(500)}"}`),
        shared(undefined),
      ),
    ).toMatch(/model provider x{60}, not/);
    expect(
      antigravityProblemIn(
        cli('{"modelProvider": {"name": "gemini"}}'),
        shared(undefined),
      ),
    ).toContain('another model provider');
  });

  it('checks every settings file it is given, in order', () => {
    expect(
      antigravityProblemIn(
        [
          { name: 'user', text: '{}' },
          { name: 'project', text: '{"modelProvider": "gemini"}' },
        ],
        shared(undefined),
      ),
    ).toContain('in project)');
  });

  it('refuses Application Default Credentials (Agent Platform)', () => {
    expect(
      antigravityProblemIn(
        cli(undefined),
        shared('{"userSettings":{"enableAdc":true}}'),
      ),
    ).toContain('Application Default Credentials');
  });

  it('refuses a settings file it cannot read rather than guess', () => {
    for (const text of ['{"modelProvider": "gemini",}', 'not json', '[1]'])
      expect(antigravityProblemIn(cli(text), shared(undefined))).toContain(
        'could not read settings.json',
      );
    expect(antigravityProblemIn(cli('{}'), shared('{'))).toContain(
      'could not read config.json',
    );
  });
});

describe('antigravitySettingsFiles', () => {
  it('reads the CLI’s settings, a project’s, and those Antigravity shares', () => {
    const files = antigravitySettingsFiles('/work/game', '/home/me');
    expect(files.cli.map((file) => file.path)).toEqual([
      expect.stringMatching(
        /me[\\/]\.gemini[\\/]antigravity-cli[\\/]settings\.json$/,
      ),
      expect.stringMatching(
        /game[\\/]\.gemini[\\/]antigravity-cli[\\/]settings\.json$/,
      ),
    ]);
    expect(files.shared).toMatch(/\.gemini[\\/]config[\\/]config\.json$/);
  });
});
