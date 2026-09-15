export const entryUrl = 'ariadne://app/index.html';
export const contentSecurityPolicy = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self'",
  "font-src 'self'",
  "connect-src 'none'",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

export function isEntryDocument(url: string): boolean {
  return url.split('#')[0] === entryUrl;
}

/** Exact URLs only; do not turn renderer input into a filesystem path. */
export function assetKey(url: string, method: string): string | null {
  if (method !== 'GET' || !url.startsWith('ariadne://app/')) return null;
  const path = url.slice('ariadne://app'.length);
  return /^\/(?:index\.html|assets\/[A-Za-z0-9_.-]+)$/.test(path) ? path : null;
}

export interface SenderIdentity {
  readonly sender: unknown;
  readonly senderFrame: { readonly url: string } | null;
}

export function validateShellRequest(
  event: SenderIdentity,
  owner: { readonly mainFrame: unknown },
  args: readonly unknown[],
): void {
  if (
    args.length !== 0 ||
    event.sender !== owner ||
    event.senderFrame === null ||
    event.senderFrame !== owner.mainFrame ||
    !isEntryDocument(event.senderFrame.url)
  ) {
    throw new Error('Invalid shell-info request');
  }
}
