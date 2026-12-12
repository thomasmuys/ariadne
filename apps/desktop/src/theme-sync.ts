import { SettingChange, type DisplaySettings } from '@ariadne/contracts';
import type { Appearance } from './appearance.ts';
import type { HostClient } from './host-client.ts';
import type { ThemeSource } from './theme.ts';

export function displaySettings(
  theme: ThemeSource,
  appearance: Appearance,
): DisplaySettings {
  const {
    accent,
    contrast,
    pageFont,
    pageFamily,
    textSize = 'standard',
  } = appearance;
  return {
    theme,
    accent,
    contrast,
    textSize,
    pageFont: pageFont === 'installed' ? { installed: pageFamily } : pageFont,
  };
}

/** The desktop keeps its startup cache and can still change it during a host restart.
 * Reconnect sends only outstanding choices, never an old copy of every field. */
export function syncTheme(
  client: Pick<HostClient, 'onState' | 'onEvent' | 'call' | 'state'>,
  current: () => DisplaySettings,
  apply: (settings: DisplaySettings) => void,
) {
  const pending = new Map<keyof DisplaySettings, SettingChange>();
  // The host broadcasts each write before acknowledging it. Keep the latest
  // broadcast even when a read or a write acknowledgement is still in flight.
  let latest: DisplaySettings | undefined;
  const show = () => {
    if (!latest) return;
    const merged = { ...latest };
    for (const { setting, value } of pending.values())
      Object.assign(merged, { [setting]: value });
    apply(merged);
  };
  client.onEvent((event) => {
    if (event.event !== 'settings.changed') return;
    latest = event.data;
    show();
  });
  function send(key: keyof DisplaySettings, change: SettingChange) {
    void client
      .call('settings.change', change)
      .then(() => {
        if (pending.get(key) !== change) return;
        pending.delete(key);
        show();
      })
      .catch((error: unknown) => {
        console.warn('[theme] Could not sync choice', error);
        if (
          client.state.status === 'connected' &&
          pending.get(key) === change
        ) {
          pending.delete(key);
          show();
        }
      });
  }
  client.onState((state) => {
    if (state.status !== 'connected') return;
    latest = undefined;
    void client
      .call('settings.get', { initial: current() })
      .then((saved) => {
        latest ??= saved;
        show();
      })
      .catch((error: unknown) =>
        console.warn('[theme] Could not load settings', error),
      );
    for (const [key, change] of pending) send(key, change);
  });
  return (before: DisplaySettings) => {
    const next = current();
    for (const key of Object.keys(next) as (keyof DisplaySettings)[]) {
      if (JSON.stringify(next[key]) === JSON.stringify(before[key])) continue;
      const change = SettingChange.parse({ setting: key, value: next[key] });
      pending.set(key, change);
      if (client.state.status === 'connected') send(key, change);
    }
  };
}
