import type { AppearancePreferences } from './appearance.ts';
// Public environment-neutral contracts. Export feature contracts when introduced.
/** Bootstrap metadata only. No content, paths, environment, or general IPC. */
export interface ShellInfo {
  readonly apiVersion: 1;
  readonly platform: 'desktop';
}

export interface DesktopBridge {
  getShellInfo(): Promise<ShellInfo>;
  getAppearance(): Promise<AppearancePreferences>;
  setAppearance(value: AppearancePreferences): Promise<void>;
}

export const shellInfoChannel = 'ariadne:shell-info:v1';

export function isShellInfo(value: unknown): value is ShellInfo {
  return (
    typeof value === 'object' &&
    value !== null &&
    Object.keys(value).length === 2 &&
    'apiVersion' in value &&
    value.apiVersion === 1 &&
    'platform' in value &&
    value.platform === 'desktop'
  );
}
export {
  defaultAppearance,
  isAppearancePreferences,
  appearanceReadChannel,
  appearanceWriteChannel,
} from './appearance.ts';
export type { AppearancePreferences } from './appearance.ts';
