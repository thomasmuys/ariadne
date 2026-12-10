/**
 * Words for an error the user can act on. Electron prefixes errors thrown
 * in the main process with where they came from, and the host's errors
 * start with their code.
 */
export function errorText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message
    .replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
    .replace(/^(bad_request|invalid_params): /, '');
}
