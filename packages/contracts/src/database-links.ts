import { z } from 'zod';

/*
 * Relations and people (#1139): what a relation's or person's value holds
 * and how it reads. A relation holds the ids of the rows, tasks or pages it
 * links; a person property holds people as refs: `me`, an identity as
 * `identity:<id>`, or someone from mail or calendar as `Name <address>`,
 * an address alone or a name alone.
 */

/** Longest person ref kept, in characters. */
export const MAX_PERSON_REF = 300;

/** The ref that means you. */
export const ME = 'me';

const IDENTITY = /^identity:([0-9a-f-]{36})$/i;
const ADDRESS = /^[^\s@<>]+@[^\s@<>]+$/;

/** Whether `text` is an address in a `Name <address>` ref. */
const isBracketed = (text: string) =>
  text.includes('@') &&
  !/[\s<>]/.test(text) &&
  !text.startsWith('@') &&
  !text.endsWith('@');

/**
 * `Name <address>` taken apart without a regex over the whole ref, which
 * could take time polynomial in its length on crafted text.
 */
function bracketed(ref: string): { name: string; address: string } | undefined {
  if (!ref.endsWith('>')) return undefined;
  const open = ref.lastIndexOf('<');
  if (open < 0) return undefined;
  const address = ref.slice(open + 1, -1);
  if (!isBracketed(address)) return undefined;
  return { name: ref.slice(0, open).trim(), address };
}

/** Who a person ref names, taken apart. */
export type PersonParts =
  | { kind: 'me' }
  | { kind: 'identity'; id: string }
  | { kind: 'contact'; name: string; address: string };

/** Why `ref` can't name a person, or undefined when it can. */
export function personRefProblem(ref: string): string | undefined {
  if (ref.length === 0 || ref.trim() !== ref) return 'Name a person.';
  if (ref.length > MAX_PERSON_REF) {
    return `A person takes at most ${MAX_PERSON_REF} characters.`;
  }
  // eslint-disable-next-line no-control-regex -- refuses control characters
  if (/[\x00-\x1f\x7f]/.test(ref)) return 'A person is one line.';
  if (ref.startsWith('identity:') && !IDENTITY.test(ref)) {
    return 'That identity is not one of yours.';
  }
  return undefined;
}

/** `ref` taken apart: you, an identity, or a contact's name and address. */
export function personParts(ref: string): PersonParts {
  if (ref === ME) return { kind: 'me' };
  const identity = IDENTITY.exec(ref);
  if (identity?.[1]) return { kind: 'identity', id: identity[1] };
  const contact = bracketed(ref);
  if (contact) {
    return {
      kind: 'contact',
      name: contact.name.replace(/^"|"$/g, '').trim(),
      address: contact.address,
    };
  }
  return ADDRESS.test(ref)
    ? { kind: 'contact', name: '', address: ref }
    : { kind: 'contact', name: ref, address: '' };
}

/** A contact as a ref: `Name <address>`, or whichever of the two it has. */
export function contactRef(name: string, address: string): string {
  const clean = name
    .replace(/[<>"\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const at = address.trim().toLowerCase();
  if (!at) return clean.slice(0, MAX_PERSON_REF);
  if (!clean || clean.toLowerCase() === at) return at;
  return `${clean} <${at}>`.slice(-MAX_PERSON_REF);
}

/** Identities' names by id, to name an identity ref. */
export type IdentityNames = ReadonlyMap<string, string>;

/** A person in words: You, an identity's name, or a contact's name or address. */
export function personName(ref: string, identities?: IdentityNames): string {
  const parts = personParts(ref);
  switch (parts.kind) {
    case 'me':
      return 'You';
    case 'identity':
      return identities?.get(parts.id) ?? 'An identity';
    case 'contact':
      return parts.name || parts.address;
  }
}

/** Someone a person property can name, as the picker lists them. */
export const Person = z.object({
  ref: z.string().max(MAX_PERSON_REF),
  name: z.string(),
  /** What tells them apart: an address, Identity, or You. */
  detail: z.string(),
});
export type Person = z.infer<typeof Person>;

/** Most people one call lists. */
export const MAX_PEOPLE_LISTED = 50;

export const DatabaseLinkMethods = {
  /**
   * People a person property can name, best first: you, your identities,
   * then people from mail and calendar whose name or address holds every
   * word of `search`.
   */
  'databases.people': {
    params: z.object({ search: z.string().max(200).optional() }),
    result: z.array(Person).max(MAX_PEOPLE_LISTED + 30),
  },
} as const;
