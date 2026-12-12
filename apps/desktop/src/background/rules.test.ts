import { describe, expect, it } from 'vitest';
import { backgroundSupported, closeGoesToTray, quitQuestion } from './rules.ts';

describe('backgroundSupported', () => {
  it('is offered on Windows, and elsewhere only when a run asks for it', () => {
    expect(backgroundSupported('win32', {})).toBe(true);
    expect(backgroundSupported('linux', {})).toBe(false);
    expect(backgroundSupported('darwin', {})).toBe(false);
    expect(backgroundSupported('linux', { ARIADNE_TRAY: '1' })).toBe(true);
    expect(backgroundSupported('linux', { ARIADNE_TRAY: '0' })).toBe(false);
  });
});

describe('closeGoesToTray', () => {
  it('hides only the last window that shows, while keeping running', () => {
    expect(closeGoesToTray({ keepRunning: true, otherVisibleWindows: 0 })).toBe(
      true,
    );
    expect(closeGoesToTray({ keepRunning: true, otherVisibleWindows: 1 })).toBe(
      false,
    );
    expect(
      closeGoesToTray({ keepRunning: false, otherVisibleWindows: 0 }),
    ).toBe(false);
  });
});

describe('quitQuestion', () => {
  it('asks nothing when no run is working', () => {
    expect(quitQuestion([], true)).toBeUndefined();
  });

  it('names one run and offers to stay in the tray', () => {
    expect(quitQuestion(['Fix the backup test'], true)).toEqual({
      message: 'An agent run is still working',
      detail:
        '• Fix the backup test\n\nQuitting stops it; you can resume it later from Agent runs.',
      buttons: ['Keep running in the tray', 'Quit anyway'],
    });
  });

  it('names the first three of many and counts the rest', () => {
    const question = quitQuestion(['A', 'B', 'C', 'D', 'E'], false);
    expect(question?.message).toBe('5 agent runs are still working');
    expect(question?.detail).toBe(
      '• A\n• B\n• C\nand 2 more\n\nQuitting stops them; you can resume them later from Agent runs.',
    );
    expect(question?.buttons).toEqual(['Don’t quit', 'Quit anyway']);
  });
});
