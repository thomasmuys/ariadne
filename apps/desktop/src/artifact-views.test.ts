import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import type { WebPreferences } from 'electron';
import type { HostClient } from './host-client.ts';

/** A stand-in for an Electron session, recording what is set on it. */
class FakeSession extends EventEmitter {
  proxy: unknown;
  handler: ((request: Request) => Promise<Response>) | undefined;
  setProxy = vi.fn((config: unknown) => {
    this.proxy = config;
    return this.proxyDone;
  });
  proxyDone: Promise<void> = Promise.resolve();
  setPermissionRequestHandler = vi.fn();
  setPermissionCheckHandler = vi.fn();
  setDevicePermissionHandler = vi.fn();
  protocol = {
    handle: (_scheme: string, handler: FakeSession['handler']) => {
      this.handler = handler;
    },
  };
}
const sessions = new Map<string, FakeSession>();
const app = new EventEmitter();

vi.mock('electron', () => ({
  app,
  session: {
    fromPartition: (name: string) => {
      if (!sessions.has(name)) sessions.set(name, new FakeSession());
      return sessions.get(name);
    },
  },
}));

const {
  guardArtifactView,
  lockArtifactView,
  setUpArtifactViews,
  viewMayNavigate,
} = await import('./artifact-views.ts');

const ID = '3f0c5a52-8d0e-4c41-9d55-2b1b0c7d9e10';
const SRC = `ariadne-artifact://artifact/${ID}?r=1`;

describe('artifact views', () => {
  it('locks an artifact view down, whatever the page asked for', () => {
    const preferences: WebPreferences = {
      nodeIntegration: true,
      preload: '/tmp/evil.js',
      webSecurity: false,
    };
    expect(
      lockArtifactView(
        preferences,
        { src: SRC, partition: 'artifacts' },
        '/app/artifact-preload.cjs',
      ),
    ).toBe(true);
    expect(preferences).toEqual({
      partition: 'artifacts',
      preload: '/app/artifact-preload.cjs',
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      webviewTag: false,
      disableDialogs: true,
      navigateOnDragDrop: false,
      spellcheck: false,
    });
  });

  it('refuses views that are not artifacts in an artifact session', () => {
    const lock = (params: Record<string, string>) =>
      lockArtifactView({}, params, '/app/artifact-preload.cjs');
    expect(lock({ src: SRC, partition: 'artifacts-web' })).toBe(true);
    expect(lock({ src: SRC })).toBe(false);
    expect(lock({ src: SRC, partition: 'persist:browser' })).toBe(false);
    expect(lock({ src: 'https://example.com', partition: 'artifacts' })).toBe(
      false,
    );
  });

  it('keeps a view and its frames on artifacts', () => {
    expect(viewMayNavigate(`ariadne-artifact://artifact/${ID}?r=2`)).toBe(true);
    expect(viewMayNavigate('about:blank')).toBe(true);
    expect(viewMayNavigate('https://example.com/?typed=secret')).toBe(false);
    expect(viewMayNavigate('ariadne-file://files/x')).toBe(false);
    expect(viewMayNavigate('about:srcdoc')).toBe(false);
  });

  it('sends offline artifacts through a proxy that goes nowhere, loopback included', async () => {
    const artifact = { network: false, html: '<p>Hi</p>' };
    const client = {
      call: vi.fn(() => Promise.resolve(artifact)),
    } as unknown as HostClient;
    sessions.clear();
    setUpArtifactViews(client);
    const offline = sessions.get('artifacts')!;
    const web = sessions.get('artifacts-web')!;
    expect(offline.proxy).toEqual({
      mode: 'fixed_servers',
      proxyRules: 'http://0.0.0.0:0',
      proxyBypassRules: '<-loopback>',
    });
    expect(web.setProxy).not.toHaveBeenCalled();
    for (const target of [offline, web]) {
      const [[request]] = target.setPermissionRequestHandler.mock.calls as [
        [(c: unknown, p: string, done: (ok: boolean) => void) => void],
      ];
      const done = vi.fn();
      request(undefined, 'media', done);
      expect(done).toHaveBeenCalledWith(false);
      const [[check]] = target.setPermissionCheckHandler.mock.calls as [
        [() => boolean],
      ];
      expect(check()).toBe(false);
    }
    const url = `ariadne-artifact://artifact/${ID}`;
    const page = await offline.handler!(new Request(url));
    expect(page.status).toBe(200);
    expect(page.headers.get('permissions-policy')).toContain('usb=()');
    // The web session never runs an artifact that may not reach the web.
    expect((await web.handler!(new Request(url))).status).toBe(404);
  });

  it('serves nothing until the offline proxy is set, and nothing if it fails', async () => {
    const call = vi.fn(() => Promise.resolve({ network: false, html: '' }));
    const client = { call } as unknown as HostClient;
    sessions.clear();
    let fail: (error: Error) => void = () => {};
    const pending = new FakeSession();
    pending.proxyDone = new Promise((_resolve, reject) => {
      fail = reject;
    });
    sessions.set('artifacts', pending);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    setUpArtifactViews(client);
    const answer = pending.handler!(
      new Request(`ariadne-artifact://artifact/${ID}`),
    );
    await Promise.resolve();
    expect(call).not.toHaveBeenCalled();
    fail(new Error('no proxy'));
    expect((await answer).status).toBe(404);
  });

  it('limits WebRTC in a view before it loads, and keeps it on artifacts', () => {
    const view = Object.assign(new EventEmitter(), {
      setWebRTCIPHandlingPolicy: vi.fn(),
      setWindowOpenHandler: vi.fn(),
    });
    guardArtifactView(view as never);
    expect(view.setWebRTCIPHandlingPolicy).toHaveBeenCalledWith(
      'disable_non_proxied_udp',
    );
    const [[open]] = view.setWindowOpenHandler.mock.calls as [[() => unknown]];
    expect(open()).toEqual({ action: 'deny' });
    const away = { url: 'https://example.com', preventDefault: vi.fn() };
    view.emit('will-frame-navigate', away);
    expect(away.preventDefault).toHaveBeenCalled();
    const redirect = { url: 'https://example.com', preventDefault: vi.fn() };
    view.emit('will-redirect', redirect);
    expect(redirect.preventDefault).toHaveBeenCalled();
    const bluetooth = vi.fn();
    view.emit(
      'select-bluetooth-device',
      { preventDefault: vi.fn() },
      [],
      bluetooth,
    );
    expect(bluetooth).toHaveBeenCalledWith('');
  });

  it("allows the inline style of a webview's shadow root, and only that", () => {
    const html = readFileSync(
      new URL('renderer/index.html', import.meta.url),
      'utf8',
    );
    const hash = createHash('sha256')
      .update(':host { display: flex; }')
      .digest('base64');
    expect(html).toContain(`style-src 'self' 'sha256-${hash}';`);
  });
});
