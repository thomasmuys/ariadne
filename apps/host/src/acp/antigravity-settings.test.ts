import { describe, expect, it } from 'vitest';
import {
  antigravityProblemIn,
  antigravitySettingsFiles,
} from './antigravity-settings.ts';

const cli = (text: string | undefined) => ({ name: 'settings.json', text });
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
        cli('{"modelProvider": "gemini"}'),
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

  it('reads its own settings as strictly as it does: a file it cannot read sets nothing', () => {
    // agy 1.5.28 logs "malformed settings json", starts on its defaults and
    // signs in with Google.
    for (const text of [
      '{\n // key\n "modelProvider": "gemini"\n}',
      '{"modelProvider": "gemini",}',
      'not json',
      '["modelProvider"]',
    ])
      expect(
        antigravityProblemIn(cli(text), shared(undefined)),
      ).toBeUndefined();
  });

  it('refuses Application Default Credentials (Agent Platform)', () => {
    expect(
      antigravityProblemIn(
        cli(undefined),
        shared('{"userSettings":{"enableAdc":true}}'),
      ),
    ).toContain('Application Default Credentials');
  });

  it('refuses a shared settings file it cannot read rather than guess', () => {
    expect(antigravityProblemIn(cli('{}'), shared('{'))).toContain(
      'could not read config.json',
    );
  });
});

describe('antigravitySettingsFiles', () => {
  it('reads the CLI’s settings and those Antigravity shares, in the home folder only', () => {
    const files = antigravitySettingsFiles('/home/me');
    expect(files.cli).toMatch(
      /me[\\/]\.gemini[\\/]antigravity-cli[\\/]settings\.json$/,
    );
    expect(files.shared).toMatch(
      /me[\\/]\.gemini[\\/]config[\\/]config\.json$/,
    );
  });
});
