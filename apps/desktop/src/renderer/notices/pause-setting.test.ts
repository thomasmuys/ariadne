// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { pauseEnd, type PauseState } from '../../notices/pause-rules.ts';
import { createPauseSetting, pauseHelp } from './pause-setting.ts';

const settle = () => new Promise((resolve) => setTimeout(resolve));

function setup(stored: PauseState) {
  let fromMain: (state: PauseState) => void = () => undefined;
  const api = {
    getNoticePause: vi.fn(() => Promise.resolve(stored)),
    setNoticePause: vi.fn(() => Promise.resolve()),
    onNoticePause: (listener: (state: PauseState) => void) => {
      fromMain = listener;
      return () => undefined;
    },
  };
  const added: { id: string; title: string; run: () => void }[] = [];
  const { element } = createPauseSetting(
    api,
    { add: (...commands: typeof added) => added.push(...commands) },
    () => undefined,
  );
  document.body.replaceChildren(element);
  const picker = element.querySelector<HTMLElement & { value: string }>(
    '#notice-pause',
  )!;
  return {
    api,
    picker,
    element,
    added,
    fromMain: (s: PauseState) => fromMain(s),
  };
}

describe('Pause notifications setting', () => {
  it('shows the pause in force and pauses or resumes from the picker', async () => {
    // An hour from 07:00 is the morning choice, so the clock is fixed.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 10, 14));
    onTestFinished(() => void vi.useRealTimers());
    const { api, picker, element, fromMain } = setup({ paused: false });
    await settle();
    expect(picker.value).toBe('off');
    picker.value = 'hour';
    picker.dispatchEvent(new Event('change'));
    expect(api.setNoticePause).toHaveBeenCalledWith('hour');
    const until = new Date(Date.now() + 3600_000).toISOString();
    fromMain({ paused: true, until });
    expect(picker.value).toBe('current');
    expect(element.textContent).toContain('Notifications that come meanwhile');
    picker.value = 'off';
    picker.dispatchEvent(new Event('change'));
    expect(api.setNoticePause).toHaveBeenLastCalledWith('resume');
  });

  it('shows a pause until turned back on as that choice', async () => {
    const { picker } = setup({ paused: true, until: null });
    await settle();
    expect(picker.value).toBe('manual');
  });

  it('shows a pause until 08:00 as the morning choice, without a second line', async () => {
    const until = pauseEnd('morning', new Date())!.toISOString();
    const { picker } = setup({ paused: true, until });
    await settle();
    expect(picker.value).toBe('morning');
    expect(
      (picker as unknown as { choices: { value: string }[] }).choices.map(
        (choice) => choice.value,
      ),
    ).toEqual(['off', 'hour', 'morning', 'manual']);
  });

  it('adds a command for each choice and Resume', () => {
    const { added, api } = setup({ paused: false });
    expect(added.map((command) => command.title)).toEqual([
      'Pause notifications for 1 hour',
      'Pause notifications until 08:00',
      'Pause notifications until I turn them back on',
      'Resume notifications',
    ]);
    added[0]?.run();
    expect(api.setNoticePause).toHaveBeenCalledWith('hour');
  });

  it('says until when in the help line', () => {
    const now = new Date(2026, 11, 10, 14);
    expect(
      pauseHelp(
        { paused: true, until: new Date(2026, 11, 11, 8).toISOString() },
        now,
      ),
    ).toMatch(/^Paused until tomorrow 08:00\./);
    expect(pauseHelp({ paused: false }, now)).toMatch(/^Holds every/);
  });
});
