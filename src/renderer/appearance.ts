import {
  AppearanceValidationError,
  defaultAppearance,
  isAppearancePreferences,
} from '../contracts/index.ts';
import type { AppearancePreferences } from '../contracts/index.ts';
const key = 'ariadne.appearance.v1';
export async function readAppearance(): Promise<AppearancePreferences> {
  if (window.ariadne) return window.ariadne.getAppearance();
  const raw = window.localStorage.getItem(key);
  if (raw === null) return defaultAppearance;
  const value: unknown = JSON.parse(raw);
  if (!isAppearancePreferences(value))
    throw new Error('Unsupported appearance preferences');
  return value;
}
export async function writeAppearance(
  value: AppearancePreferences,
): Promise<void> {
  if (window.ariadne) {
    const result = await window.ariadne.setAppearance(value);
    if (result) throw new AppearanceValidationError(result.fieldErrors);
    return;
  }
  const previous = window.localStorage.getItem(key);
  if (previous !== null) {
    let supported = false;
    try {
      supported = isAppearancePreferences(JSON.parse(previous));
    } catch {
      /* Preserve malformed input below. */
    }
    if (!supported)
      window.localStorage.setItem(
        `${key}.recovery.${crypto.randomUUID()}`,
        previous,
      );
  }
  window.localStorage.setItem(key, JSON.stringify(value));
}
