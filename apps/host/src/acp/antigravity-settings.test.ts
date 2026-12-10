import { describe, expect, it } from 'vitest';
import {
  antigravityProblemIn,
  antigravitySettingsFiles,
} from './antigravity-settings.ts';

describe('antigravityProblemIn', () => {
  it('accepts the Google account: no settings, or none about sign-in', () => {
    expect(antigravityProblemIn(undefined, undefined)).toBeUndefined();
    expect(
      antigravityProblemIn('{"agentMode": ""}', '{"userSettings":{}}'),
    ).toBeUndefined();
    expect(
      antigravityProblemIn(
        '{"modelProvider": ""}',
        '{"userSettings":{"enableAdc":false}}',
      ),
    ).toBeUndefined();
    // A file it cannot read itself says nothing about the sign-in.
    expect(antigravityProblemIn('not json', '[true]')).toBeUndefined();
  });

  it('refuses a Gemini API key or another model provider', () => {
    expect(
      antigravityProblemIn(
        '{\n // key\n "modelProvider": "gemini"\n}',
        undefined,
      ),
    ).toContain('Gemini API key');
    expect(
      antigravityProblemIn(
        `{"modelProvider": "${'x'.repeat(500)}"}`,
        undefined,
      ),
    ).toMatch(/model provider x{60},/);
  });

  it('refuses Application Default Credentials (Agent Platform)', () => {
    expect(
      antigravityProblemIn(undefined, '{"userSettings":{"enableAdc":true}}'),
    ).toContain('Application Default Credentials');
  });
});

describe('antigravitySettingsFiles', () => {
  it('reads the CLI’s settings and those Antigravity shares', () => {
    const files = antigravitySettingsFiles('/home/me');
    expect(files.cli).toMatch(
      /\.gemini[\\/]antigravity-cli[\\/]settings\.json$/,
    );
    expect(files.shared).toMatch(/\.gemini[\\/]config[\\/]config\.json$/);
  });
});
