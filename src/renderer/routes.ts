export type Route =
  | { readonly kind: 'workspace' }
  | { readonly kind: 'item'; readonly itemId: string }
  | { readonly kind: 'unavailable' };

// The fragment keeps the entry document unchanged for local desktop assets.
export function parseRoute(hash: string): Route {
  if (hash === '' || hash === '#' || hash === '#/')
    return { kind: 'workspace' };
  const match = /^#\/items\/([^/]+)$/.exec(hash);
  if (!match?.[1]) return { kind: 'unavailable' };
  try {
    const itemId = decodeURIComponent(match[1]);
    if (
      !itemId ||
      Array.from(itemId).some(
        (character) =>
          character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
      )
    )
      return { kind: 'unavailable' };
    return { kind: 'item', itemId };
  } catch {
    return { kind: 'unavailable' };
  }
}

export function itemHref(itemId: string): string {
  return `#/items/${encodeURIComponent(itemId)}`;
}

export function subscribeToRoute(onChange: () => void): () => void {
  window.addEventListener('hashchange', onChange);
  return () => {
    window.removeEventListener('hashchange', onChange);
  };
}

export function currentHash(): string {
  return window.location.hash;
}
