import {
  AppearanceValidationError,
  appearancePreferencesSchema,
  validationIssues,
} from '../contracts/index.ts';
import type { AppearancePreferences } from '../contracts/index.ts';
import {
  createApplicationService,
  localOwner,
  localOwnerAuthorization,
} from './application.ts';
export interface AppearancePersistence {
  read(): AppearancePreferences;
  write(value: AppearancePreferences): void;
}
/** Presentation state has no content revision or resource side effects. */
export function createAppearanceOperations(store: AppearancePersistence) {
  return {
    read: (): AppearancePreferences => store.read(),
    write(value: unknown): void {
      const parsed = appearancePreferencesSchema.safeParse(value);
      if (!parsed.success)
        throw new AppearanceValidationError(validationIssues(parsed.error));
      store.write(parsed.data);
    },
  };
}

/** Trusted local composition for the desktop appearance adapter. */
export function createLocalAppearanceService(store: AppearancePersistence) {
  const service = createApplicationService(
    localOwner,
    localOwnerAuthorization,
    {
      appearance: createAppearanceOperations(store),
    },
  );
  return service;
}
