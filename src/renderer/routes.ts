export type Route =
  | { readonly kind: 'workspace' }
  | { readonly kind: 'item'; readonly itemId: string }
  | { readonly kind: 'container'; readonly containerId: string }
  | { readonly kind: 'unavailable' };

// The fragment keeps the entry document unchanged for local desktop assets.
export function parseRoute(hash: string): Route {
  if (hash === '' || hash === '#' || hash === '#/')
    return { kind: 'workspace' };
  const match = /^#\/(items|containers)\/([^/]+)$/.exec(hash);
  if (!match?.[2]) return { kind: 'unavailable' };
  try {
    const itemId = decodeURIComponent(match[2]);
    if (
      !itemId ||
      Array.from(itemId).some(
        (character) =>
          character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
      )
    )
      return { kind: 'unavailable' };
    return match[1] === 'items'
      ? { kind: 'item', itemId }
      : { kind: 'container', containerId: itemId };
  } catch {
    return { kind: 'unavailable' };
  }
}
export function itemHref(itemId: string): string {
  return `#/items/${encodeURIComponent(itemId)}`;
}
export function containerHref(containerId: string): string {
  return `#/containers/${encodeURIComponent(containerId)}`;
}

const returnKey = 'ariadne.renderer.returnHref.v1';
function entryState(): Record<string, unknown> {
  const state: unknown = window.history.state;
  return typeof state === 'object' && state !== null && !Array.isArray(state)
    ? (state as Record<string, unknown>)
    : {};
}
export function rememberItemOrigin(href: string): void {
  window.history.replaceState({ ...entryState(), [returnKey]: href }, '');
}
interface Navigation {
  readonly hash: string;
  readonly returnHref: string | null;
}
let snapshot: Navigation | undefined;
export function currentNavigation(): Navigation {
  const candidate = entryState()[returnKey];
  const returnHref =
    typeof candidate === 'string' && parseRoute(candidate).kind === 'item'
      ? candidate
      : null;
  const hash = window.location.hash;
  if (snapshot?.hash !== hash || snapshot.returnHref !== returnHref)
    snapshot = { hash, returnHref };
  return snapshot;
}
export function subscribeToRoute(onChange: () => void): () => void {
  const changed = (event: HashChangeEvent): void => {
    // New explicit Workspace links get their own return target. Existing Back
    // entries retain the invoking control recorded on that specific entry.
    if (
      parseRoute(window.location.hash).kind === 'workspace' &&
      currentNavigation().returnHref === null &&
      event.oldURL
    ) {
      const previous = parseRoute(new URL(event.oldURL).hash);
      if (previous.kind === 'item')
        rememberItemOrigin(itemHref(previous.itemId));
    }
    onChange();
  };
  window.addEventListener('hashchange', changed);
  window.addEventListener('popstate', onChange);
  return () => {
    window.removeEventListener('hashchange', changed);
    window.removeEventListener('popstate', onChange);
  };
}
