/** Supplied by the trusted application composition, never a command payload. */
export interface Authorship {
  readonly kind: 'human' | 'agent';
  readonly identity: string;
  readonly externalSessionId: string | null;
}

/** Existing pre-v11 accepted history and pending intents cannot be reclassified. */
export interface StoredAuthorship {
  readonly kind: Authorship['kind'] | 'unknown';
  readonly identity: string;
  readonly externalSessionId: string | null;
}

export interface ChangeAttribution extends StoredAuthorship {
  readonly occurredAt: string;
}

/** Local receipts retain their pre-v11 key. External principal keys are disjoint. */
export function receiptActorKey(actor: {
  readonly kind: 'local-owner' | 'external';
  readonly id: string;
}): string {
  return actor.kind === 'local-owner'
    ? actor.id
    : `external:${JSON.stringify(actor.id)}`;
}

export function authorshipOf(actor: {
  readonly id: string;
  readonly authorship: 'human' | 'agent';
  readonly externalSessionId: string | null;
}): Authorship {
  const kind: unknown = actor.authorship;
  if (
    !actor.id ||
    (kind !== 'human' && kind !== 'agent') ||
    (actor.externalSessionId !== null && !actor.externalSessionId)
  )
    throw new Error('Invalid trusted actor');
  return {
    kind,
    identity: actor.id,
    externalSessionId: actor.externalSessionId,
  };
}
