import { z } from 'zod';

/** Longest sign-in page address and output a sign-in reports. */
export const MAX_SIGN_IN_URL_CHARS = 4000;
export const MAX_SIGN_IN_TEXT_CHARS = 4000;
/** Longest code the user can paste from the sign-in page. */
export const MAX_SIGN_IN_CODE_CHARS = 2000;

/**
 * A sign-in Ariadne runs with a tool's own command (a connection's, or
 * GitHub's for an identity):
 * - `state`: `waiting` while the tool waits for the user to finish in the
 *   browser; `done` once it signed in; `failed` when it ended otherwise;
 *   `stopped` when the user or Ariadne stopped it.
 * - `url`: the sign-in page the tool printed, for when the browser did not
 *   open by itself; null until it prints one.
 * - `text`: the end of what the tool printed, without terminal codes, so
 *   a one-time code or why it failed shows.
 * - `takesCode`: whether the tool takes a code the sign-in page shows
 *   (Claude Code does, when its page can't reach it by itself).
 */
export const SignInProgress = z.object({
  state: z.enum(['waiting', 'done', 'failed', 'stopped']),
  url: z
    .url({ protocol: /^https$/ })
    .max(MAX_SIGN_IN_URL_CHARS)
    .nullable(),
  text: z.string().max(MAX_SIGN_IN_TEXT_CHARS),
  takesCode: z.boolean(),
});
export type SignInProgress = z.infer<typeof SignInProgress>;
