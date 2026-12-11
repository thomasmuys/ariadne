// @vitest-environment happy-dom
import type { HostEvent } from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMeetingAlertSetting } from './meeting-alert-setting.ts';

const settle = () => new Promise((resolve) => setTimeout(resolve));

function setup({
  stored = 5,
  connected = true,
  setFails = false,
}: { stored?: number | null; connected?: boolean; setFails?: boolean } = {}) {
  let hear: (event: HostEvent) => void = () => undefined;
  const errors: unknown[] = [];
  const call = vi.fn((method: string, params?: unknown) => {
    if (method === 'calendars.alertSetting')
      return Promise.resolve({ minutes: stored });
    if (method === 'calendars.setAlertSetting') {
      if (setFails) return Promise.reject(new Error('offline'));
      stored = (params as { minutes: number | null }).minutes;
      return Promise.resolve({ minutes: stored });
    }
    return Promise.reject(new Error(`Unexpected ${method}`));
  });
  const state = { connected };
  const part = createMeetingAlertSetting({
    api: {
      call,
      onHostEvent: (listener: (event: HostEvent) => void) => {
        hear = listener;
        return () => undefined;
      },
    } as never,
    connected: () => state.connected,
    onError: (error) => errors.push(error),
  });
  document.body.replaceChildren(part.element);
  const changed = (minutes: number | null) =>
    hear({
      type: 'event',
      event: 'calendars.alertSettingChanged',
      data: { minutes } as never,
    });
  return { part, call, errors, state, changed };
}

afterEach(() => document.body.replaceChildren());

describe('the meeting notification setting', () => {
  it('shows the lead time once loaded, and is labelled', async () => {
    const t = setup({ stored: 10 });
    expect(t.part.picker.disabled).toBe(true);
    t.part.load();
    await settle();
    expect(t.part.picker.disabled).toBe(false);
    expect(t.part.picker.value).toBe('10');
    expect(t.part.picker.textContent).toContain('10 minutes before');
    expect(t.part.element.querySelector('label')?.textContent).toBe(
      'Notify before meetings',
    );
  });

  it('saves a new choice, Off included', async () => {
    const t = setup();
    t.part.load();
    await settle();
    t.part.picker.value = 'off';
    t.part.picker.dispatchEvent(new Event('change'));
    expect(t.call).toHaveBeenCalledWith('calendars.setAlertSetting', {
      minutes: null,
    });
    t.part.picker.value = '1';
    t.part.picker.dispatchEvent(new Event('change'));
    expect(t.call).toHaveBeenLastCalledWith('calendars.setAlertSetting', {
      minutes: 1,
    });
  });

  it('shows what is in force when saving fails', async () => {
    const t = setup({ setFails: true });
    t.part.load();
    await settle();
    t.part.picker.value = '15';
    t.part.picker.dispatchEvent(new Event('change'));
    await settle();
    await settle();
    expect(t.errors).toHaveLength(1);
    expect(t.part.picker.value).toBe('5');
  });

  it('follows another window, but not under the user choosing', async () => {
    const t = setup();
    t.part.load();
    await settle();
    t.changed(15);
    expect(t.part.picker.value).toBe('15');
    t.part.picker.focus();
    t.changed(null);
    expect(t.part.picker.value).toBe('15');
    t.part.picker.blur();
    expect(t.part.picker.value).toBe('off');
  });

  it('turns off while the host is away and loads again on its return', async () => {
    const t = setup({ connected: false });
    t.part.load();
    expect(t.call).not.toHaveBeenCalled();
    expect(t.part.picker.disabled).toBe(true);
    t.state.connected = true;
    t.part.setConnected(true);
    await settle();
    expect(t.part.picker.disabled).toBe(false);
    t.state.connected = false;
    t.part.setConnected(false);
    expect(t.part.picker.disabled).toBe(true);
  });
});
