import { describe, expect, it } from 'vitest';
import { startUpHelp } from './start-up-setting.ts';

describe('startUpHelp', () => {
  const state = { on: true, inTray: true, turnedOffInWindows: false };

  it('says how Ariadne starts', () => {
    expect(startUpHelp(state)).toContain('waits in the notification area');
    expect(startUpHelp({ ...state, inTray: false })).toContain(
      'opens its window',
    );
    expect(startUpHelp({ ...state, on: false })).toMatch(/^Off/);
  });

  it('says when Windows turned it off, whatever Ariadne has', () => {
    expect(startUpHelp({ ...state, turnedOffInWindows: true })).toContain(
      'Settings › Apps › Startup',
    );
  });
});
