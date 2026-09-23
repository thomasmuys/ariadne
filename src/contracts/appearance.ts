import { z } from 'zod';
import { validationIssues, type ValidationIssue } from './validation.ts';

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
export const appearancePreferencesSchema = z.strictObject({
  version: z.literal(1),
  density: z.enum(['comfortable', 'compact']),
  textSize: z.enum(['standard', 'large', 'extra-large']),
});
const fieldErrorSchema = z.strictObject({
  code: z.enum(['required', 'type', 'format', 'size', 'unknown']),
  path: z.string().max(128),
  message: z.string().max(128),
});
export const appearanceWriteResultSchema = z.union([
  z.undefined(),
  z.strictObject({
    status: z.literal('invalid'),
    reason: z.literal('Invalid appearance request'),
    fieldErrors: z.array(fieldErrorSchema).max(8),
  }),
]);
export type AppearanceWriteResult = z.infer<typeof appearanceWriteResultSchema>;
export function invalidAppearance(value: unknown) {
  const parsed = appearancePreferencesSchema.safeParse(value);
  return parsed.success
    ? null
    : {
        status: 'invalid' as const,
        reason: 'Invalid appearance request' as const,
        fieldErrors: validationIssues(parsed.error),
      };
}
/** Structured local error for renderer save failures. */
export class AppearanceValidationError extends Error {
  readonly fieldErrors: readonly ValidationIssue[];
  constructor(fieldErrors: readonly ValidationIssue[]) {
    super('Invalid appearance request');
    this.name = 'AppearanceValidationError';
    this.fieldErrors = fieldErrors;
  }
}
export function isAppearancePreferences(
  value: unknown,
): value is AppearancePreferences {
  return appearancePreferencesSchema.safeParse(value).success;
}
