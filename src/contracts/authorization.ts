/** Stable, redacted denial shared by application and owning feature operations. */
export class AuthorizationDeniedError extends Error {
  readonly code = 'forbidden' as const;
  constructor() {
    super('Operation is not authorized');
  }
}
