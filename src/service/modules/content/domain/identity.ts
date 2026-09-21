/** Canonical UUIDv4 identifiers are opaque; never derive them from content. */
declare const itemIdBrand: unique symbol;
export type ItemId = string & { readonly [itemIdBrand]: true };
const pattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export function parseItemId(value: unknown): ItemId {
  if (typeof value !== 'string' || !pattern.test(value))
    throw new Error('Invalid content item ID');
  return value as ItemId;
}
/** Inject a cryptographically random UUIDv4 source at the infrastructure boundary. */
export function allocateItemId(randomUuid: () => string): ItemId {
  return parseItemId(randomUuid());
}
const linkPrefix = 'ariadne:item:';
export function encodeItemLink(id: ItemId): string {
  return linkPrefix + parseItemId(id);
}
export function decodeItemLink(value: string): ItemId {
  if (!value.startsWith(linkPrefix))
    throw new Error('Invalid internal item link');
  return parseItemId(value.slice(linkPrefix.length));
}
