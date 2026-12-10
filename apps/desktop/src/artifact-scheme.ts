import { protocol } from 'electron';
import { ARTIFACT_URL_SCHEME, artifactIdFromUrl } from '@ariadne/contracts';
import type { HostClient } from './host-client.ts';

/*
 * Artifacts load from ariadne-artifact:// in a frame sandboxed to scripts
 * only. The policy below is what keeps one off the network: it may run its
 * own inline code and data: images, and nothing else, unless the user lets
 * it reach the web. Its origin is opaque, so it never shares the app's
 * storage, and the window keeps it from navigating anywhere else.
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
 * Tells the page around the frame how tall the artifact is, so it shows
 * without a scrollbar of its own. The page caps what it accepts.
 */
const HEIGHT_SCRIPT = `<script>(() => {
  const send = () => parent.postMessage({ ariadneArtifactHeight: Math.ceil(document.documentElement.getBoundingClientRect().height) }, '*');
  new ResizeObserver(send).observe(document.documentElement);
  addEventListener('load', send);
  send();
})();</script>`;

/**
 * Chromium applies no Content-Security-Policy to WebRTC, so an offline
 * artifact could still reach a STUN or TURN server. This runs before the
 * artifact's own code: it takes WebRTC away, and keeps the artifact from
 * making child frames, which would come with WebRTC of their own. A child
 * frame written in through `innerHTML` and read in the same breath still
 * gets past it (see DECISIONS.md, 2026-12-10).
 */
const GUARD_SCRIPT = `<script>(() => {
  const strip = (w) => {
    for (const name of Object.getOwnPropertyNames(w)) {
      if (!/^(webkit)?RTC/.test(name)) continue;
      try {
        delete w[name];
        Object.defineProperty(w, name, { value: undefined });
      } catch {}
    }
  };
  strip(window);
  const frames = new Set(['iframe', 'frame', 'object', 'embed', 'portal']);
  const create = Document.prototype.createElement;
  Document.prototype.createElement = function (name, options) {
    if (frames.has(String(name).toLowerCase())) throw new DOMException('Artifacts cannot make frames.', 'NotSupportedError');
    return create.call(this, name, options);
  };
  const createNS = Document.prototype.createElementNS;
  Document.prototype.createElementNS = function (ns, name, options) {
    if (frames.has(String(name).toLowerCase())) throw new DOMException('Artifacts cannot make frames.', 'NotSupportedError');
    return createNS.call(this, ns, name, options);
  };
  new MutationObserver((records) => {
    for (const record of records)
      for (const node of record.addedNodes) {
        if (!(node instanceof Element)) continue;
        for (const frame of [node, ...node.querySelectorAll('iframe, frame, object, embed')])
          if (frames.has(frame.localName)) frame.remove();
      }
  }).observe(document, { childList: true, subtree: true });
})();</script>`;

/** A doctype at the very start, which must stay first: no regex over the whole page. */
function doctypeEnd(html: string): number {
  const start = html.slice(0, 200);
  const lead = start.length - start.trimStart().length;
  if (
    !start
      .slice(lead, lead + 9)
      .toLowerCase()
      .startsWith('<!doctype')
  )
    return 0;
  const end = start.indexOf('>', lead);
  return end === -1 ? 0 : end + 1;
}

/**
 * The page as served: the guard script first (after a doctype, which keeps
 * the page out of quirks mode), the artifact's HTML, then the height script.
 */
export function artifactPage(html: string): string {
  const at = doctypeEnd(html);
  return `${html.slice(0, at)}${GUARD_SCRIPT}${html.slice(at)}\n${HEIGHT_SCRIPT}`;
}

/**
 * Whether a frame may go from `from` to `to`. A frame that shows an
 * artifact only ever shows artifacts: a link inside it can't take it to
 * the web, which would carry off what the user typed into it.
 */
export function frameMayNavigate(
  from: string | undefined,
  to: string,
): boolean {
  if (!from?.startsWith(`${ARTIFACT_URL_SCHEME}:`)) return true;
  return artifactIdFromUrl(to) !== undefined;
}

const notFound = () => new Response(null, { status: 404 });

/** Serves artifacts from the host. Call once the app is ready. */
export function serveArtifacts(client: HostClient): void {
  protocol.handle(ARTIFACT_URL_SCHEME, async (request) => {
    const id = artifactIdFromUrl(request.url);
    if (!id || request.method !== 'GET') return notFound();
    try {
      const artifact = await client.call('artifacts.get', { id });
      return new Response(artifactPage(artifact.html), {
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'content-security-policy': artifactPolicy(artifact.network),
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
          'referrer-policy': 'no-referrer',
          'x-dns-prefetch-control': 'off',
        },
      });
    } catch {
      return notFound();
    }
  });
}
