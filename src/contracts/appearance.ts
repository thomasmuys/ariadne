export interface AppearancePreferences {
  readonly version: 1;
  readonly density: 'comfortable' | 'compact';
  readonly textSize: 'standard' | 'large' | 'extra-large';
}
export const defaultAppearance: AppearancePreferences = {
  version: 1,
  density: 'comfortable',
  textSize: 'standard',
};
export const appearanceReadChannel = 'ariadne:appearance-read:v1';
export const appearanceWriteChannel = 'ariadne:appearance-write:v1';
export function isAppearancePreferences(
  value: unknown,
): value is AppearancePreferences {
  return (
    typeof value === 'object' &&
    value !== null &&
    Object.keys(value).length === 3 &&
    'version' in value &&
    value.version === 1 &&
    'density' in value &&
    (value.density === 'comfortable' || value.density === 'compact') &&
    'textSize' in value &&
    (value.textSize === 'standard' ||
      value.textSize === 'large' ||
      value.textSize === 'extra-large')
  );
}
