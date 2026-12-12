import { describe, expect, it } from 'vitest';
import { firstWindow, onlyBackground, relaunchArgs } from './start-mode.ts';

describe('firstWindow', () => {
  const start = (
    args: string[],
    trial?: Parameters<typeof firstWindow>[0]['trial'],
    supported = true,
  ) => firstWindow({ supported, args, trial });

  it('shows the window on a usual start', () => {
    expect(start([])).toBe('shown');
    expect(start(['--updated'], { kind: 'trial', inTray: false })).toBe(
      'shown',
    );
  });

  it('starts in the tray at sign-in with no window', () => {
    expect(start(['--background'])).toBe('none');
    // Not where there is no tray.
    expect(start(['--background'], undefined, false)).toBe('shown');
  });

  it('comes back in the tray after an update begun there', () => {
    // On trial, the window loads hidden so the build can prove itself.
    expect(start(['--updated'], { kind: 'trial', inTray: true })).toBe(
      'hidden',
    );
    // The build a rollback put back, or the failed one started again.
    expect(start(['--updated'], { kind: 'rolled-back', inTray: true })).toBe(
      'none',
    );
    expect(start([], { kind: 'failed', inTray: true })).toBe('none');
    // A record from long ago says nothing.
    expect(start([], { kind: 'over', inTray: true })).toBe('shown');
  });

  it('loads the window hidden at sign-in while an update is on trial', () => {
    expect(start(['--background'], { kind: 'trial', inTray: false })).toBe(
      'hidden',
    );
  });
});

describe('relaunchArgs', () => {
  it('adds --background once in the tray, and drops it otherwise', () => {
    expect(relaunchArgs(['--x'], true)).toEqual(['--x', '--background']);
    expect(relaunchArgs(['--background', '--x'], true)).toEqual([
      '--x',
      '--background',
    ]);
    expect(relaunchArgs(['--background', '--x'], false)).toEqual(['--x']);
  });
});

describe('onlyBackground', () => {
  it('spots a launch that asks only to wait in the tray', () => {
    expect(onlyBackground(['C:\\ariadne.exe', '--background'])).toBe(true);
    expect(onlyBackground(['C:\\ariadne.exe'])).toBe(false);
  });
});
