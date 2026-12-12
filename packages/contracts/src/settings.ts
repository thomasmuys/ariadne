import { z } from 'zod';
import { MeetingAlertSetting } from './meeting-alerts.ts';

export const ThemeSource = z.enum(['system', 'light', 'dark']);
export const Accent = z.enum([
  'monochrome',
  'indigo',
  'blue',
  'violet',
  'orange',
  'rose',
]);
export const Contrast = z.enum(['standard', 'high']);
export const TextSize = z.enum(['small', 'standard', 'large']);
// Installed names go into a quoted CSS string in every window.
export const FontFamily = z
  .string()
  .max(100)
  .regex(/^[\p{L}\p{N}][\p{L}\p{N} ._&+'()-]*$/u);
const PageTypeface = z.union([
  z.enum(['sans', 'serif', 'mono']),
  z.strictObject({ installed: FontFamily }),
]);

export const DisplaySettings = z.strictObject({
  theme: ThemeSource,
  accent: Accent,
  contrast: Contrast,
  textSize: TextSize,
  pageFont: PageTypeface,
});
export type DisplaySettings = z.infer<typeof DisplaySettings>;
export const GeneralSettings = DisplaySettings.extend({
  meetingAlert: MeetingAlertSetting,
});
export type GeneralSettings = z.infer<typeof GeneralSettings>;

function choice<K extends string, V extends z.ZodType>(setting: K, value: V) {
  return z.strictObject({ setting: z.literal(setting), value });
}

export const SettingChange = z.discriminatedUnion('setting', [
  choice('theme', ThemeSource),
  choice('accent', Accent),
  choice('contrast', Contrast),
  choice('textSize', TextSize),
  choice('pageFont', PageTypeface),
  choice('meetingAlert', MeetingAlertSetting),
]);
export type SettingChange = z.infer<typeof SettingChange>;

export const SettingsMethods = {
  'settings.get': {
    params: z.strictObject({ initial: DisplaySettings.optional() }),
    result: GeneralSettings,
  },
  'settings.change': { params: SettingChange, result: GeneralSettings },
};
export const SettingsChanged = z.object({
  type: z.literal('event'),
  event: z.literal('settings.changed'),
  data: DisplaySettings,
});
