import { isAppearancePreferences } from '../contracts/index.ts';
import type { AppearancePreferences } from '../contracts/index.ts';
export interface AppearancePersistence {
  read(): AppearancePreferences;
  write(value: AppearancePreferences): void;
}
/** Presentation state has no content revision or resource side effects. */
export function createAppearanceOperations(store: AppearancePersistence) {
  return {
    read: (): AppearancePreferences => store.read(),
    write(value: unknown): void {
      if (!isAppearancePreferences(value))
        throw new Error('Invalid appearance preferences');
      store.write(value);
    },
  };
}
