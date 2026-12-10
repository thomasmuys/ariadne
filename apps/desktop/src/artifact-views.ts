import {
  app,
  session,
  type Session,
  type WebContents,
  type WebPreferences,
} from 'electron';
import { join } from 'node:path';
import { artifactIdFromUrl, artifactPartition } from '@ariadne/contracts';
import { serveArtifacts } from './artifact-scheme.ts';
import type { HostClient } from './host-client.ts';

/*
 * Artifacts run in `<webview>`s, each its own page with its own session,
 * rather than in frames of the app's window. Chromium applies no
 * Content-Security-Policy to WebRTC, and a page can always get it back
 * through a child frame, so the limit has to sit below the page: every
 * artifact view may send WebRTC only through a proxy
 * (`disable_non_proxied_udp`), and the offline session's proxy does not
 * exist. Its connections, WebRTC's included, all fail. Artifacts the user
 * lets reach the web run in a second session with a real network.
 */

/** A proxy nothing listens on: every connection through it fails. */
const NO_PROXY = 'http://0.0.0.0:0';

/** The partitions artifact views may use. */
const PARTITIONS = new Set<string>([
  artifactPartition(false),
  artifactPartition(true),
]);

/**
 * Whether an artifact view, or a frame in it, may go to `url`: only to
 * artifacts, or to the empty page a new frame starts with. A link can't
 * take it to the web, which would carry off what the user typed into it.
 */
export function viewMayNavigate(url: string): boolean {
  return url === 'about:blank' || artifactIdFromUrl(url) !== undefined;
}

/**
 * Locks down a `<webview>` the window is about to attach, or says no
 * (false) to one that is not an artifact in an artifact session. Whatever
 * the page asked for, the view is sandboxed, with no Node, no webviews of
 * its own and only the app's script that reports its height.
 */
export function lockArtifactView(
  preferences: WebPreferences,
  params: Record<string, string>,
  preload: string,
): boolean {
  const partition = params.partition ?? '';
  if (!PARTITIONS.has(partition)) return false;
  if (!artifactIdFromUrl(params.src ?? '')) return false;
  // Start from nothing, so no key the page set (a preload, Node, web
  // security, experimental features) survives into the view.
  for (const key of Object.keys(preferences)) {
    delete (preferences as Record<string, unknown>)[key];
  }
  Object.assign(preferences, {
    // Electron takes the view's session from here, not from `params`.
    partition,
    preload,
    sandbox: true,
    contextIsolation: true,
    nodeIntegration: false,
    nodeIntegrationInSubFrames: false,
    webviewTag: false,
    disableDialogs: true,
    navigateOnDragDrop: false,
    spellcheck: false,
  } satisfies WebPreferences);
  return true;
}

/** Keeps a running artifact view to artifacts: no navigation, no windows. */
function guardView(contents: WebContents): void {
  // Before its first load: WebRTC may only go through the session's proxy.
  contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-frame-navigate', (event) => {
    if (!viewMayNavigate(event.url)) event.preventDefault();
  });
  contents.on('will-attach-webview', (event) => event.preventDefault());
  // Electron would otherwise pick the first Bluetooth device it finds.
  contents.on('select-bluetooth-device', (event, _devices, callback) => {
    event.preventDefault();
    callback('');
  });
}

/**
 * No permissions at all: no camera, microphone, notifications or
 * fullscreen, and no USB, HID or serial device, chosen or not.
 */
function denyPermissions(target: Session): void {
  target.setPermissionRequestHandler((_contents, _permission, callback) =>
    callback(false),
  );
  target.setPermissionCheckHandler(() => false);
  target.setDevicePermissionHandler(() => false);
  target.on('select-hid-device', (event, _details, callback) => {
    event.preventDefault();
    callback();
  });
  target.on('select-serial-port', (event, _ports, _contents, callback) => {
    event.preventDefault();
    callback('');
  });
  target.on('select-usb-device', (event, _details, callback) => {
    event.preventDefault();
    callback();
  });
}

/**
 * Sets up both artifact sessions and the lock on every artifact view.
 * Call once the app is ready, before any window opens.
 */
export function setUpArtifactViews(client: HostClient): void {
  for (const web of [false, true]) {
    const target = session.fromPartition(artifactPartition(web));
    denyPermissions(target);
    const ready = web
      ? Promise.resolve()
      : target.setProxy({
          mode: 'fixed_servers',
          proxyRules: NO_PROXY,
          // Loopback too: Chromium otherwise skips the proxy for it.
          proxyBypassRules: '<-loopback>',
        });
    // Failing closed: without its proxy the session serves nothing.
    ready.catch((error: unknown) => {
      console.error('Artifacts stay off: their session has no proxy.', error);
    });
    serveArtifacts(target, web, client, ready);
  }
  // Every webview is an artifact view: windows refuse any other (below).
  app.on('web-contents-created', (_event, contents) => {
    if (contents.getType() === 'webview') guardView(contents);
  });
}

/** Lets a window attach artifact views and nothing else. */
export function allowArtifactViews(contents: WebContents): void {
  const preload = join(import.meta.dirname, 'artifact-preload.cjs');
  contents.on('will-attach-webview', (event, preferences, params) => {
    if (!lockArtifactView(preferences, params, preload)) event.preventDefault();
  });
}
