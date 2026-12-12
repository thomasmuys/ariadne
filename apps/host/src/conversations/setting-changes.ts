import { SettingChange, type GeneralSettings } from '@ariadne/contracts';
import { z } from 'zod';
import type { Settings } from '../settings/store.ts';
import { RpcError } from '../rpc.ts';
import type { NewChange } from './changes.ts';

export const SettingUndo = z.object({
  kind: z.literal('setting-changed'),
  before: SettingChange,
  after: SettingChange,
});

const labels: Record<keyof GeneralSettings, string> = {
  theme: 'Theme',
  accent: 'Accent',
  contrast: 'Contrast',
  pageFont: 'Page font',
  textSize: 'Text size',
  meetingAlert: 'Notify before meetings',
};

export function watchSetting(
  { settings }: { settings?: Settings | undefined },
  args: unknown,
) {
  const parsed = SettingChange.safeParse(args);
  if (!settings || !parsed.success) return () => undefined;
  const { setting } = parsed.data;
  const read = () =>
    SettingChange.parse({ setting, value: settings.get()[setting] });
  const before = read();
  return (): NewChange | undefined => {
    const after = read();
    if (JSON.stringify(before) === JSON.stringify(after)) return undefined;
    const { value } = after;
    const choice =
      value === null
        ? 'Off'
        : typeof value === 'object'
          ? value.installed
          : typeof value === 'number'
            ? value + ' min'
            : value;
    return {
      summary: 'Changed',
      ref: {
        kind: 'settings',
        id: setting === 'meetingAlert' ? 'notifications' : 'appearance',
        title: labels[setting] + ' to ' + choice,
      },
      undo: { kind: 'setting-changed', before, after },
    };
  };
}

export function undoSetting(
  settings: Settings | undefined,
  { before, after }: z.infer<typeof SettingUndo>,
) {
  if (!settings || before.setting !== after.setting)
    throw new RpcError('bad_request', 'This setting is unavailable.');
  if (
    JSON.stringify(settings.get()[after.setting]) !==
    JSON.stringify(after.value)
  )
    throw new RpcError('bad_request', 'This setting has changed since.');
  settings.change(before);
}
