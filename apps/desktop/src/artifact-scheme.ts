import type { Session } from 'electron';
import { ARTIFACT_URL_SCHEME, artifactIdFromUrl } from '@ariadne/contracts';
import type { HostClient } from './host-client.ts';

/*
 * Artifacts load from ariadne-artifact:// in views of their own (see
 * artifact-views.ts). The policy below keeps one to its own code: inline
 * scripts and styles, data: and blob: resources, nothing from the network
 * unless the user lets it reach the web. Its `sandbox` gives it an opaque
 * origin, so it never shares storage, and no popups, forms or dialogs.
 */

/** The Content-Security-Policy an artifact is served with. */
export function artifactPolicy(network: boolean): string {
  const web = network ? ' https:' : '';
  return [
    "default-src 'none'",
    `script-src 'unsafe-inline' 'unsafe-eval' data: blob:${web}`,
    `style-src 'unsafe-inline' data:${web}`,
    `img-src data: blob:${web}`,
    `font-src data:${web}`,
    `media-src data: blob:${web}`,
    `connect-src ${network ? 'https: wss:' : "'none'"}`,
    'worker-src blob:',
    "form-action 'none'",
    "base-uri 'none'",
    "frame-src 'none'",
    'sandbox allow-scripts',
  ].join('; ');
}

/**
 * Features an artifact's page may not use. In a view it is a top-level page,
 * where these are on unless the response turns them off.
 */
export const ARTIFACT_PERMISSIONS = [
  'bluetooth',
  'camera',
  'display-capture',
  'fullscreen',
  'geolocation',
  'hid',
  'idle-detection',
  'local-fonts',
  'microphone',
  'payment',
  'serial',
  'usb',
]
  .map((feature) => `${feature}=()`)
  .join(', ');

const notFound = () => new Response(null, { status: 404 });

/**
 * The policy to serve an artifact with in a session, or undefined when that
 * session must not run it: the web session has a real network, which WebRTC
 * would reach whatever the policy says, so it runs only artifacts the user
 * let reach the web. The offline session runs any, offline.
 */
export function servedPolicy(
  sessionHasWeb: boolean,
  artifactHasWeb: boolean,
): string | undefined {
  if (sessionHasWeb && !artifactHasWeb) return undefined;
  return artifactPolicy(sessionHasWeb);
}

/**
 * Serves artifacts from the host in one of the artifact sessions. `ready`
 * settles once the session is set up; nothing is served before.
 */
export function serveArtifacts(
  session: Session,
  web: boolean,
  client: HostClient,
  ready: Promise<unknown>,
): void {
  session.protocol.handle(ARTIFACT_URL_SCHEME, async (request) => {
    const id = artifactIdFromUrl(request.url);
    if (!id || request.method !== 'GET') return notFound();
    try {
      await ready;
      const artifact = await client.call('artifacts.get', { id });
      const policy = servedPolicy(web, artifact.network);
      if (!policy) return notFound();
      return new Response(artifact.html, {
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'content-security-policy': policy,
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
          'referrer-policy': 'no-referrer',
          'x-dns-prefetch-control': 'off',
          'permissions-policy': ARTIFACT_PERMISSIONS,
        },
      });
    } catch {
      // Gone, unreachable host, or a session without its proxy.
      return notFound();
    }
  });
}
