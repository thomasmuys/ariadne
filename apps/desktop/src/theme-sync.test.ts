import type { DisplaySettings, HostEvent } from '@ariadne/contracts';
import { expect, it, vi } from 'vitest';
import type { HostConnectionState } from './host-client.ts';
import { displaySettings, syncTheme } from './theme-sync.ts';
import { DEFAULT_APPEARANCE } from './appearance.ts';

it('keeps offline choices over a reconnect and ignores a read older than an agent change', async () => {
  const initial = displaySettings('system', DEFAULT_APPEARANCE);
  let current = initial;
  let state: HostConnectionState = { status: 'connecting' };
  let notify: (event: HostEvent) => void = () => {};
  let connect: (state: HostConnectionState) => void = () => {};
  const read = Promise.withResolvers<DisplaySettings>();
  const write = Promise.withResolvers<DisplaySettings>();
  const call = vi.fn((method: string) =>
    method === 'settings.get' ? read.promise : write.promise,
  );
  const save = syncTheme(
    {
      get state() {
        return state;
      },
      call: call as never,
      onEvent(listener) {
        notify = listener;
        return () => {};
      },
      onState(listener) {
        connect = listener;
        return () => {};
      },
    },
    () => current,
    (settings) => {
      current = settings;
    },
  );
  current = { ...initial, accent: 'rose' };
  save(initial);
  expect(call).not.toHaveBeenCalled();
  state = { status: 'connected' } as HostConnectionState;
  connect(state);
  expect(call).toHaveBeenLastCalledWith('settings.change', {
    setting: 'accent',
    value: 'rose',
  });
  const push = (data: DisplaySettings) =>
    notify({ type: 'event', event: 'settings.changed', data });
  push({ ...initial, theme: 'dark' });
  expect(current).toMatchObject({ theme: 'dark', accent: 'rose' });
  push({ ...current, contrast: 'high' });
  write.resolve(initial);
  read.resolve(initial);
  await Promise.all([read.promise, write.promise]);
  expect(current).toMatchObject({
    theme: 'dark',
    accent: 'rose',
    contrast: 'high',
  });
  push({ ...initial, textSize: 'large' });
  expect(current).toEqual({ ...initial, textSize: 'large' });
});
